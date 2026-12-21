import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  ConversionCanceledError,
  Input,
  Output,
  Quality,
  type ConversionVideoOptions,
  type EncodedPacket,
  type Mp4OutputFormat,
  type WebMOutputFormat,
} from "mediabunny";
import type { EncodePlan } from "@/lib/video/bitrate";
import { createBlurFitter } from "@/lib/video/engines/blur-fit";
import { encodeTimeline } from "@/lib/video/engines/composer";
import {
  deviceEncoders,
  ensureAacEncoder,
  FORMATS,
  outputFormat,
  videoBitrateMode,
  type BitrateMode,
  type DeviceEncoders,
} from "@/lib/video/engines/encode-formats";
import type { EncodeJob, SupportCheck, TimelineJob, VideoEngine, VideoInfo } from "@/lib/video/engines/types";
import { EngineUnsupportedError, ExportCanceledError } from "@/lib/video/errors";
import { mediabunnyTransform, type FrameEdits } from "@/lib/video/frame";
import type { Container } from "@/lib/video/recipe";

export type { BitrateMode, DeviceEncoders } from "@/lib/video/engines/encode-formats";

/** Read a clip's basics. Throws when Mediabunny can't read the container or finds no video. */
export async function probeWithMediabunny(file: File): Promise<VideoInfo> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new EngineUnsupportedError("No video track found.");
    const audio = await input.getPrimaryAudioTrack();
    // computeDuration() is the last end timestamp, not the length, when the file doesn't start at 0.
    const startSec = Math.max(0, await input.getFirstTimestamp());
    return {
      durationSec: (await input.computeDuration()) - startSec,
      startSec,
      width: video.displayWidth,
      height: video.displayHeight,
      rotation: video.rotation,
      videoCodec: video.codec,
      audioCodec: audio?.codec ?? null,
      hasAudio: audio !== null,
      readableByMediabunny: true,
    };
  } finally {
    input.dispose();
  }
}

interface Discarded {
  reason: string;
  track: { isVideoTrack(): boolean };
}

/**
 * Constant bitrate tracks targets most closely, but not every device encoder offers it.
 * When the video track can't be encoded in constant mode, set up again in variable mode.
 */
export async function initWithBitrateFallback<C extends { discardedTracks: readonly Discarded[] }>(
  init: (mode: BitrateMode) => Promise<C>,
  dispose: (c: C) => Promise<void>
): Promise<{ conversion: C; mode: BitrateMode }> {
  const constant = await init("constant");
  const unencodable = constant.discardedTracks.some(
    (d) => d.reason === "no_encodable_target_codec" && d.track.isVideoTrack()
  );
  if (!unencodable) return { conversion: constant, mode: "constant" };
  await dispose(constant);
  return { conversion: await init("variable"), mode: "variable" };
}

/**
 * Mediabunny turns, flips horizontally, crops, then resizes: our edit order, once `mediabunnyTransform`
 * has folded a vertical flip into a half turn plus a horizontal flip. The crop is in the turned and
 * flipped picture. The blurred background is drawn by hand after all of that.
 */
function pictureOptions(edits: FrameEdits, plan: EncodePlan): ConversionVideoOptions {
  const { rotate, flip } = mediabunnyTransform(edits.rotate, edits.flipH, edits.flipV);
  const transform = { rotate, flip, crop: edits.crop ?? undefined };
  if (edits.fit !== "blur") {
    return { ...transform, width: plan.width, height: plan.height, fit: edits.fit === "cover" ? "cover" : "fill" };
  }
  const fit = createBlurFitter(plan);
  return {
    ...transform,
    // `process` gets each frame after rotate/flip/crop (and no resize, since width/height are unset).
    // Draw its raw pixels: `sample.draw()` would apply the file's own rotation a second time when
    // Mediabunny skips re-rendering. Mediabunny closes the sample and the frame made from our canvas.
    process: (sample) => fit(sample.toCanvasImageSource(), sample.squarePixelWidth, sample.squarePixelHeight),
    processedWidth: plan.width,
    processedHeight: plan.height,
  };
}

/** The muxer method every encoded video packet goes through (MP4 and WebM alike). */
type AddVideoPacket = (track: unknown, packet: EncodedPacket, ...rest: unknown[]) => Promise<void>;

/**
 * Reports the end time (output seconds) of each encoded video packet as the muxer receives it.
 * Conversion's own progress counts frames handed to the encoder, which can run far ahead of the
 * encoder where frames leave its queue at once (phones), and then sits near 100% for most of the
 * encode. Conversion has no public per-packet hook, so this wraps the output's muxer, which exists
 * from `new Output()` (a private field: package.json pins Mediabunny's exact version for it). Returns
 * false when this Mediabunny build has no such muxer method; the caller then keeps Conversion's
 * progress. Like the method it wraps, the wrapper is async (Mediabunny calls it as
 * `add(...).catch(...)`), and a report that throws is ignored: progress is display only and must
 * never cost a packet.
 */
export function watchEncodedVideo(output: Output, onEncodedEnd: (sec: number) => void): boolean {
  const muxer = (output as unknown as { _muxer?: { addEncodedVideoPacket?: AddVideoPacket } })._muxer;
  const add = muxer?.addEncodedVideoPacket;
  if (!muxer || typeof add !== "function") return false;
  muxer.addEncodedVideoPacket = async function (this: unknown, ...args: Parameters<AddVideoPacket>) {
    try {
      onEncodedEnd(args[1].timestamp + args[1].duration);
    } catch {
      // Display only (see above).
    }
    return add.apply(this, args);
  };
  return true;
}

interface Attempt {
  conversion: Conversion;
  input: Input;
  output: Output<Mp4OutputFormat | WebMOutputFormat, BufferTarget>;
  discardedTracks: Conversion["discardedTracks"];
}

async function encode(job: EncodeJob): Promise<Blob> {
  // Timeline recipes need the low-level composer; plain ones keep the proven Conversion path.
  if (job.timeline) return encodeTimeline({ ...job, timeline: job.timeline });
  const { file, info, trim, plan, edits, container, signal, onProgress } = job;
  const format = FORMATS[container];
  if (signal.aborted) throw new ExportCanceledError();
  const wantAudio = plan.audioBps > 0 && info.hasAudio;
  if (wantAudio && format.audio === "aac") await ensureAacEncoder();
  if (signal.aborted) throw new ExportCanceledError();
  const picture = pictureOptions(edits, plan);

  // Each set-up attempt needs its own fresh input and output.
  const setUp = async (mode: BitrateMode): Promise<Attempt> => {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const output = new Output({ format: outputFormat(container), target: new BufferTarget() });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: "primary",
      // Mediabunny trims in absolute file time; our trims are relative to the clip's start.
      ...(trim ? { trim: { start: info.startSec + trim.start, end: info.startSec + trim.end } } : {}),
      video: {
        ...picture,
        codec: format.video,
        // Constant mode tracks the requested bitrate far more closely (measured 1.00x vs 1.35x at 3 Mbps).
        quality: new Quality({ bitrate: plan.videoBps, bitrateMode: mode }),
        forceTranscode: true,
        allowTransformationMetadata: false,
      },
      audio: wantAudio
        ? {
            codec: format.audio,
            quality: new Quality({ bitrate: plan.audioBps }),
            numberOfChannels: 2,
            sampleRate: 48_000,
            forceTranscode: true,
          }
        : { discard: true },
    });
    return { conversion, input, output, discardedTracks: conversion.discardedTracks };
  };
  const tearDown = async (a: Attempt) => {
    await a.conversion.cancel().catch(() => {});
    a.input.dispose();
  };

  const { conversion: attempt } = await initWithBitrateFallback(setUp, tearDown);
  const { conversion, output } = attempt;

  try {
    // A conversion can be "valid" while silently dropping a track we need (e.g. undecodable audio).
    const lost = conversion.discardedTracks.filter(
      (d) => d.reason !== "discarded_by_user" && (d.track.isVideoTrack() || (wantAudio && d.track.isAudioTrack()))
    );
    if (!conversion.isValid || lost.length > 0) {
      const reasons = lost.map((d) => `${d.track.type}: ${d.reason}`).join(", ") || "invalid conversion";
      throw new EngineUnsupportedError(`The fast engine can't process this file (${reasons}).`);
    }

    // Honest progress: how much of the output the encoder has produced, held under 1 until the file is
    // finalized. Without the muxer hook, Conversion's own (input-side) progress is the best there is.
    // Progress is display only: a callback that throws never fails the encode.
    const report = (fraction: number) => {
      try {
        onProgress(fraction);
      } catch {
        // Display only.
      }
    };
    const outputSec = trim ? trim.end - trim.start : info.durationSec;
    let encodedEnd = 0;
    const watching =
      outputSec > 0 &&
      watchEncodedVideo(output, (end) => {
        if (end <= encodedEnd) return;
        encodedEnd = end;
        report(Math.min(0.99, end / outputSec));
      });
    if (!watching) conversion.onProgress = report;
    const onAbort = () => void conversion.cancel();
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      // An abort during setup above fired before the listener existed.
      if (signal.aborted) {
        await conversion.cancel();
        throw new ExportCanceledError();
      }
      await conversion.execute();
    } catch (e) {
      if (e instanceof ConversionCanceledError || signal.aborted) throw new ExportCanceledError();
      throw e;
    } finally {
      signal.removeEventListener("abort", onAbort);
    }

    const bytes = output.target.buffer;
    if (!bytes) throw new Error("The fast engine produced no data.");
    if (watching) report(1);
    return new Blob([bytes], { type: format.mimeType });
  } finally {
    attempt.input.dispose();
  }
}

/**
 * The fast engine's precheck: can this device read the file (with a timeline, every clip) and encode
 * `plan` into `container`?
 */
export async function checkFastEngine(
  info: VideoInfo,
  plan: EncodePlan,
  container: Container,
  encoders: DeviceEncoders = deviceEncoders,
  timeline: TimelineJob | null = null
): Promise<SupportCheck> {
  if (!encoders.hasVideoEncoder()) {
    return { ok: false, reason: "This browser has no built-in video encoder." };
  }
  // In a timeline every clip, clip 1 included, is named by its number.
  const unreadable = timeline?.clips.findIndex((c) => !c.info.readableByMediabunny) ?? -1;
  if (unreadable >= 0) {
    return { ok: false, reason: `The fast engine can't read clip ${unreadable + 1}.` };
  }
  if (!info.readableByMediabunny) {
    return { ok: false, reason: "The fast engine can't read this file type." };
  }
  const { video, videoName, audio } = FORMATS[container];
  // AAC falls back to a software encoder (see `ensureAacEncoder`); Opus has none. Checked before
  // the video size because no smaller size would fix it. A timeline writes sound (silence for clips
  // without any) whenever the plan has audio.
  const wantAudio = plan.audioBps > 0 && (timeline !== null || info.hasAudio);
  if (wantAudio && audio === "opus" && !(await encoders.canEncodeAudio("opus", plan))) {
    return { ok: false, reason: "This browser can't encode Opus audio for WebM." };
  }
  if ((await videoBitrateMode(video, plan, encoders)) === null) {
    return { ok: false, reason: `This browser can't encode ${videoName} at ${plan.width}×${plan.height}.`, smallerMayWork: true };
  }
  return { ok: true };
}

export const webcodecsEngine: VideoEngine = {
  id: "webcodecs",
  precheck: (info, plan, container, timeline) => checkFastEngine(info, plan, container, deviceEncoders, timeline ?? null),
  encode,
};
