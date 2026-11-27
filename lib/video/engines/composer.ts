/**
 * The fast engine for timeline recipes (merge, speed, reverse, loop, fades, text and watermark), on
 * Mediabunny's low-level API. A `CanvasSink` per clip turns, flips, crops and sizes its pictures; each is
 * drawn with the overlay and the fade onto one output canvas, which feeds a `CanvasSource`. Browser-only.
 */
import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  Input,
  Output,
  Quality,
  type CanvasSinkOptions,
  type InputVideoTrack,
  type WrappedCanvas,
} from "mediabunny";
import { OUTPUT_RATE } from "@/lib/video/audio-dsp";
import type { EncodePlan } from "@/lib/video/bitrate";
import {
  fadeGain,
  needsResample,
  OUTPUT_FPS,
  outputFrameTimes,
  sourceTimeAt,
  windowSegments,
  type Segment,
} from "@/lib/video/compose-plan";
import { createBlurFitter } from "@/lib/video/engines/blur-fit";
import type { ComposeClip, EncodeJob, TimelineJob } from "@/lib/video/engines/types";
import { ensureAacEncoder, FORMATS, outputFormat, videoBitrateMode } from "@/lib/video/engines/encode-formats";
import { sinkTransform } from "@/lib/video/engines/sink-transform";
import { EngineUnsupportedError, ExportCanceledError } from "@/lib/video/errors";
import type { FrameEdits } from "@/lib/video/frame";
import type { Size } from "@/lib/video/geometry";
import { renderOverlayFrame } from "@/lib/video/overlay";

/** Decoded canvases one reverse window may hold at once, in bytes. */
const REVERSE_BUDGET_BYTES = 160e6;
const REVERSE_MIN_FRAMES = 4;
const REVERSE_MAX_FRAMES = 90;
/** Canvases a forward sink cycles through: each is drawn before the next one is decoded. */
const FORWARD_POOL = 2;
/** A source frame showing for less than this inside its segment is skipped (frames cut by a trim or window). */
const MIN_FRAME_SEC = 0.001;
/** Slack for comparing timestamps read back from a file. */
const EPS = 1e-6;
const AUDIO_CHANNELS = 2;

type Picture = HTMLCanvasElement | OffscreenCanvas;
type Check = () => void;
type Paint = (reader: ClipReader, picture: Picture | null, outSec: number, durationSec: number) => Promise<void>;

/** How many output frames of a reversed segment are decoded and held at once, for canvases of this size. */
export function reverseWindowFrames(width: number, height: number): number {
  const frames = Math.floor(REVERSE_BUDGET_BYTES / (width * height * 4));
  return Math.min(REVERSE_MAX_FRAMES, Math.max(REVERSE_MIN_FRAMES, frames));
}

/** One clip's decoder, ready to draw its pictures onto the output canvas. */
interface ClipReader {
  sink: CanvasSink;
  /** The file time of the clip's source time 0. */
  startSec: number;
  /** Size of each decoded canvas. */
  frame: Size;
  draw(picture: Picture): void;
}

/**
 * The sink turns and mirrors by the file's own metadata and then the user's edits (its `rotation` and
 * `flip` replace the file's, so `sinkTransform` combines them as Conversion does), then crops in the
 * turned and flipped picture. Same-shape and cover clips come out at the plan size; blur-fit clips come
 * out whole and are fitted over their blurred copy.
 */
async function clipReader(
  track: InputVideoTrack,
  clip: ComposeClip,
  edits: FrameEdits,
  plan: EncodePlan,
  reversed: boolean,
  out: OffscreenCanvasRenderingContext2D,
  blurFitter: () => ReturnType<typeof createBlurFitter>
): Promise<ClipReader> {
  const { rotation, flip } = sinkTransform(await track.getRotation(), await track.getFlip(), edits.rotate, edits.flipH, edits.flipV);
  const transform: CanvasSinkOptions = {
    rotation,
    flip,
    crop: clip.crop ?? undefined,
    // A reverse window keeps many canvases alive, so each must be its own; forward play reuses a few.
    poolSize: reversed ? 0 : FORWARD_POOL,
  };
  const startSec = clip.info.startSec;
  if (clip.fit === "blur") {
    const fit = blurFitter();
    // The display size, turned by the user (a mirror doesn't change the shape).
    const turned =
      edits.rotate % 180 === 0
        ? { width: clip.info.width, height: clip.info.height }
        : { width: clip.info.height, height: clip.info.width };
    return {
      sink: new CanvasSink(track, transform),
      startSec,
      frame: clip.crop ? { width: clip.crop.width, height: clip.crop.height } : turned,
      draw: (picture) => out.drawImage(fit(picture, picture.width, picture.height), 0, 0),
    };
  }
  return {
    sink: new CanvasSink(track, {
      ...transform,
      width: plan.width,
      height: plan.height,
      fit: clip.fit === "cover" ? "cover" : "fill",
    }),
    startSec,
    frame: { width: plan.width, height: plan.height },
    draw: (picture) => out.drawImage(picture, 0, 0, plan.width, plan.height),
  };
}

/** The clip-relative source time to show at `outSec`, kept inside the segment (a reversed one starts at its exclusive end). */
function insideSource(seg: Segment, outSec: number): number {
  return Math.min(Math.max(sourceTimeAt(seg, outSec), seg.srcStart), seg.srcEnd - EPS);
}

/** Frees a canvas's pixels now rather than at the next garbage collection. */
function freeCanvas(picture: Picture): void {
  picture.width = 0;
  picture.height = 0;
}

/** Speed 1, forward: every source frame with its own timing (variable frame rate), cut to the segment. */
async function playForward(seg: Segment, r: ClipReader, paint: Paint): Promise<void> {
  const from = r.startSec + seg.srcStart;
  for await (const wc of r.sink.canvases(from, r.startSec + seg.srcEnd)) {
    const t = seg.outStart + (wc.timestamp - from);
    const start = Math.max(t, seg.outStart);
    const end = Math.min(t + (wc.duration > 0 ? wc.duration : 1 / OUTPUT_FPS), seg.outEnd);
    if (end - start >= MIN_FRAME_SEC) await paint(r, wc.canvas, start, end - start);
  }
}

/** Another speed, forward: one frame per step of the 30 fps output grid. */
async function playResampled(seg: Segment, r: ClipReader, paint: Paint): Promise<void> {
  const times = outputFrameTimes(seg);
  let last: WrappedCanvas | null = null;
  let i = 0;
  for await (const wc of r.sink.canvasesAtTimestamps(times.map((t) => r.startSec + insideSource(seg, t)))) {
    last = wc ?? last;
    await paint(r, last?.canvas ?? null, times[i++], 1 / OUTPUT_FPS);
  }
}

/**
 * For each wanted source time (rising), the latest frame at or before it, decoded forward from the key
 * frame before the first. Frames no time wants are freed at once.
 */
async function decodeLatest(r: ClipReader, wanted: number[], check: Check): Promise<(WrappedCanvas | null)[]> {
  const picked: (WrappedCanvas | null)[] = [];
  let prev: WrappedCanvas | null = null;
  let prevPicked = false;
  const first = r.startSec + wanted[0];
  const end = r.startSec + wanted[wanted.length - 1] + 1 / OUTPUT_FPS;
  try {
    for await (const wc of r.sink.canvases(first, end)) {
      const ts = wc.timestamp - r.startSec;
      // Times before this frame show the previous one.
      while (picked.length < wanted.length && wanted[picked.length] < ts - EPS) {
        picked.push(prev);
        prevPicked ||= prev !== null;
      }
      if (prev && !prevPicked) freeCanvas(prev.canvas);
      prev = wc;
      prevPicked = false;
      // Checked once `prev` holds this canvas, so a failure here still frees it.
      check();
      if (picked.length === wanted.length) break;
    }
    while (picked.length < wanted.length) {
      picked.push(prev);
      prevPicked = true;
    }
    if (prev && !prevPicked) freeCanvas(prev.canvas);
    return picked;
  } catch (e) {
    for (const wc of [...picked, prev]) if (wc) freeCanvas(wc.canvas);
    throw e;
  }
}

/**
 * Reverse: walk the output frames in groups that fit the memory budget. Each group decodes its source
 * range forward, keeps the frame for each output time, plays them backwards, then frees them.
 */
async function playReversed(seg: Segment, r: ClipReader, paint: Paint, check: Check): Promise<void> {
  const times = outputFrameTimes(seg);
  const size = reverseWindowFrames(r.frame.width, r.frame.height);
  for (let g = 0; g < times.length; g += size) {
    const group = times.slice(g, g + size);
    // Source time falls as output time rises; decode in rising order.
    const wanted = group.map((t) => insideSource(seg, t)).reverse();
    const pictures = await decodeLatest(r, wanted, check);
    try {
      for (let k = 0; k < group.length; k++) {
        await paint(r, pictures[group.length - 1 - k]?.canvas ?? null, group[k], 1 / OUTPUT_FPS);
      }
    } finally {
      for (const wc of pictures) if (wc) freeCanvas(wc.canvas);
    }
  }
}

/** Placeholder sound until the real audio loop: zeros for `seconds`, in 1 s chunks. */
async function writeSilence(audio: AudioSampleSource, seconds: number, check: Check): Promise<void> {
  const total = Math.round(seconds * OUTPUT_RATE);
  for (let done = 0; done < total; done += OUTPUT_RATE) {
    check();
    const frames = Math.min(OUTPUT_RATE, total - done);
    const sample = new AudioSample({
      data: new Float32Array(frames * AUDIO_CHANNELS),
      format: "f32-planar",
      numberOfChannels: AUDIO_CHANNELS,
      sampleRate: OUTPUT_RATE,
      timestamp: done / OUTPUT_RATE,
    });
    try {
      await audio.add(sample);
    } finally {
      sample.close();
    }
  }
}

/**
 * Runs the loops together, so the muxer gets every track in time. The first failure stops the others at
 * their next `check` and runs `onFailure` (to release the encoders they may be waiting on); it is
 * rethrown once every loop has ended, so nothing still reads an input when it is disposed.
 */
async function runTogether(loops: ((check: Check) => Promise<void>)[], checkAbort: Check, onFailure: () => void): Promise<void> {
  const state: { failure: { error: unknown } | null } = { failure: null };
  const check = () => {
    checkAbort();
    if (state.failure) throw state.failure.error;
  };
  await Promise.all(
    loops.map((loop) =>
      loop(check).catch((error: unknown) => {
        if (state.failure) return;
        state.failure = { error };
        onFailure();
      })
    )
  );
  if (state.failure) throw state.failure.error;
}

/**
 * Encodes the timeline's window: its segments in order, each clip through its own sink, with the
 * overlay on every frame and the fade over everything. Speed 1 keeps each clip's frame timing; other
 * speeds and reverse output 30 fps. When the plan has audio, the sound is silence for now.
 * Rejects with `ExportCanceledError` on abort and `InvalidEditError` for an unreadable watermark.
 */
export async function encodeTimeline(job: EncodeJob & { timeline: TimelineJob }): Promise<Blob> {
  const { plan, edits, container, signal, onProgress, timeline } = job;
  const { window } = timeline;
  const format = FORMATS[container];
  const checkAbort = () => {
    if (signal.aborted) throw new ExportCanceledError();
  };
  checkAbort();
  const segments = windowSegments(timeline.segments, window);
  if (segments.length === 0) throw new Error("The timeline has no video in this window.");
  const windowSec = window.end - window.start;
  const wantAudio = plan.audioBps > 0;
  if (wantAudio && format.audio === "aac") await ensureAacEncoder();
  checkAbort();
  // Drawn once, reused on every frame.
  const overlay = await renderOverlayFrame(timeline.text, timeline.watermark, plan);
  checkAbort();
  // Constant mode tracks the requested bitrate far more closely, where the device offers it.
  const bitrateMode = (await videoBitrateMode(format.video, plan)) ?? "variable";
  checkAbort();

  const canvas = new OffscreenCanvas(plan.width, plan.height);
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("No 2D canvas context.");

  let progress = 0;
  const video = new CanvasSource(canvas, {
    codec: format.video,
    quality: new Quality({ bitrate: plan.videoBps, bitrateMode }),
    // Honest progress: how much of the window the encoder has finished.
    onEncodedPacket: (packet) => {
      const p = Math.min(0.99, (packet.timestamp + packet.duration) / windowSec);
      if (p > progress) {
        progress = p;
        onProgress(p);
      }
    },
  });
  const audio = wantAudio ? new AudioSampleSource({ codec: format.audio, quality: new Quality({ bitrate: plan.audioBps }) }) : null;
  const output = new Output({ format: outputFormat(container), target: new BufferTarget() });
  output.addVideoTrack(video);
  if (audio) output.addAudioTrack(audio);

  const inputs: Input[] = [];
  try {
    const readers = new Map<number, ClipReader>();
    let blur: ReturnType<typeof createBlurFitter> | null = null;
    const blurFitter = () => (blur ??= createBlurFitter(plan));
    for (const i of Array.from(new Set(segments.map((s) => s.clip)))) {
      const clip = timeline.clips[i];
      const input = new Input({ source: new BlobSource(clip.file), formats: ALL_FORMATS });
      inputs.push(input);
      const track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) {
        throw new EngineUnsupportedError(`The fast engine can't decode clip ${i + 1}.`);
      }
      const reversed = segments.some((s) => s.clip === i && s.reverse);
      readers.set(i, await clipReader(track, clip, edits, plan, reversed, ctx, blurFitter));
      checkAbort();
    }
    await output.start();

    const writeVideo = async (check: Check) => {
      let first = true;
      const paint: Paint = async (reader, picture, outSec, durationSec) => {
        check();
        if (picture) {
          reader.draw(picture);
        } else {
          ctx.fillStyle = "#000";
          ctx.fillRect(0, 0, plan.width, plan.height);
        }
        if (overlay) ctx.drawImage(overlay, 0, 0);
        const gain = fadeGain(outSec, timeline.totalSec, timeline.fadeInSec, timeline.fadeOutSec);
        if (gain < 1) {
          ctx.fillStyle = `rgba(0,0,0,${1 - gain})`;
          ctx.fillRect(0, 0, plan.width, plan.height);
        }
        // The window's first frame starts the file, even when the 30 fps grid starts a little later, and
        // its last stops at the window's end rather than a whole grid step past it.
        const start = first ? window.start : outSec;
        const end = Math.min(outSec + durationSec, window.end);
        first = false;
        await video.add(start - window.start, end - start);
      };
      for (const seg of segments) {
        const reader = readers.get(seg.clip);
        if (!reader) throw new Error(`Clip ${seg.clip + 1} is not open.`);
        if (!needsResample(seg)) await playForward(seg, reader, paint);
        else if (seg.reverse) await playReversed(seg, reader, paint, check);
        else await playResampled(seg, reader, paint);
      }
    };
    await runTogether(
      audio ? [writeVideo, (check) => writeSilence(audio, windowSec, check)] : [writeVideo],
      checkAbort,
      () => void output.cancel()
    );
    checkAbort();
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    if (signal.aborted) throw new ExportCanceledError();
    throw e;
  } finally {
    for (const input of inputs) input.dispose();
  }

  onProgress(1);
  const bytes = output.target.buffer;
  if (!bytes) throw new Error("The fast engine produced no data.");
  return new Blob([bytes], { type: format.mimeType });
}
