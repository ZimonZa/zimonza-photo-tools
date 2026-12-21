/**
 * Extract the sound as MP3. The edits run through `exportVideo` into an MP4 with a tiny picture; its
 * sound is then converted to MP3 by Mediabunny with the LAME encoder extension (`@mediabunny/mp3-encoder`,
 * MPL-2.0, LAME itself LGPL), both loaded only when an MP3 is made.
 */
import { ExportCanceledError, InvalidEditError, OutputUnsupportedError } from "@/lib/video/errors";
import type { VideoInfo } from "@/lib/video/engines/types";
import type { ExportStatus, FallbackAnswer, FallbackQuestion } from "@/lib/video/export";
import { MIN_SIDE, resolveFrame, type OutputFrame } from "@/lib/video/frame";
import {
  NEVER_ABORTED,
  outputStem,
  pipeline,
  probeOptions,
  progressShare,
  requireDecoding,
  throwIfAborted,
  type PipelineDeps,
} from "@/lib/video/outputs/common";
import { clipsOf, type EditRecipe } from "@/lib/video/recipe";

/** The MP3 bitrates offered, in kbps. */
export const MP3_BITRATES = [128, 192] as const;

/** Share of the progress bar the edited MP4 fills; the MP3 encode fills the rest. */
const EXPORT_SHARE = 0.7;
/** Long side of the throwaway picture the sound travels with, in px. */
const PICTURE_LONG_SIDE = 160;

export interface Mp3Options {
  /** One of `MP3_BITRATES`. */
  kbps: number;
  signal?: AbortSignal;
  /** 0..0.7 while the edits are exported, 0.7..1 while the MP3 is encoded. */
  onProgress?(p: number): void;
  onStatus?(s: ExportStatus): void;
  confirmFallback?(f: FallbackQuestion): Promise<FallbackAnswer>;
}

export interface Mp3Deps extends PipelineDeps {
  /** Converts the sound of `video` to MP3 at `kbps`. Rejects with `ExportCanceledError` when `signal` aborts. */
  encodeMp3(video: Blob, options: { kbps: number; signal: AbortSignal; onProgress(p: number): void }): Promise<Blob>;
}

/**
 * The smallest picture the sound can travel with: a 160 px long side, or more when the picture is so
 * thin that its short side would fall under what an encoder takes.
 */
function tinyFrame(recipe: EditRecipe, info: VideoInfo): OutputFrame {
  const display = { width: info.width, height: info.height };
  const picture = resolveFrame(display, recipe.rotate, recipe.crop, { kind: "source", maxLongSide: null }).base;
  const long = Math.max(picture.width, picture.height);
  const short = Math.min(picture.width, picture.height);
  // One px over the minimum, against rounding when the size is scaled.
  return { kind: "source", maxLongSide: Math.max(PICTURE_LONG_SIDE, Math.ceil(((MIN_SIDE + 1) * long) / short)) };
}

/**
 * Saves the edited video's sound as an MP3: every edit that changes the sound (trim, merge, speed,
 * reverse, loop, volume, fades). Rejects with `InvalidEditError` when the recipe is muted or no clip has
 * sound, `OutputUnsupportedError` at once when this browser can't decode the MP4's sound,
 * `ExportCanceledError` when `signal` aborts, `RangeError` for a bitrate not in `MP3_BITRATES`, and
 * whatever `exportVideo` rejects with for the edits.
 */
export async function exportMp3(
  recipe: EditRecipe,
  options: Mp3Options,
  deps?: Partial<Mp3Deps>
): Promise<{ blob: Blob; fileName: string }> {
  const { kbps, signal, onProgress, onStatus, confirmFallback } = options;
  if (!(MP3_BITRATES as readonly number[]).includes(kbps)) throw new RangeError(`MP3 bitrate must be one of ${MP3_BITRATES.join(", ")} kbps.`);
  if (recipe.muted) throw new InvalidEditError("Turn the sound on to make an MP3.");
  throwIfAborted(signal);
  await requireDecoding(deps, "audio", "This browser can't make MP3s. Try Chrome, Edge or Safari.");
  throwIfAborted(signal);
  const d = await pipeline(deps);
  const encodeMp3 = deps?.encodeMp3 ?? encodeMp3Audio;

  const infos: VideoInfo[] = [];
  for (const clip of clipsOf(recipe)) {
    infos.push(await d.probe(clip.file, probeOptions(onStatus, signal)));
    throwIfAborted(signal);
  }
  if (!infos.some((info) => info.hasAudio)) throw new InvalidEditError("This video has no sound to save as MP3.");

  const video = await d.exportVideo(
    {
      ...recipe,
      container: "mp4",
      splitSec: null,
      // The picture is tiny, so the top level costs next to nothing and keeps the most of the sound.
      size: { kind: "quality", level: "high" },
      frame: tinyFrame(recipe, infos[0]),
    },
    { signal, onStatus, confirmFallback, onProgress: progressShare(onProgress, 0, EXPORT_SHARE) }
  );
  throwIfAborted(signal);
  const blob = await encodeMp3(video.blob, {
    kbps,
    signal: signal ?? NEVER_ABORTED,
    onProgress: progressShare(onProgress, EXPORT_SHARE, 1),
  });
  return { blob, fileName: `${outputStem(recipe.file.name)}.mp3` };
}

let mp3Ready: Promise<void> | null = null;

/** Browsers have no MP3 encoder of their own; register the free LAME one, once. */
function ensureMp3Encoder(): Promise<void> {
  mp3Ready ??= (async () => {
    const { canEncodeAudio } = await import("mediabunny");
    if (!(await canEncodeAudio("mp3"))) {
      const { registerMp3Encoder } = await import("@mediabunny/mp3-encoder");
      registerMp3Encoder();
    }
  })().catch((e: unknown) => {
    mp3Ready = null;
    throw e;
  });
  return mp3Ready;
}

/** Converts the sound of `video` to an MP3 at `kbps` with Mediabunny, dropping the picture. Browser-only. */
export async function encodeMp3Audio(
  video: Blob,
  { kbps, signal, onProgress }: { kbps: number; signal: AbortSignal; onProgress(p: number): void }
): Promise<Blob> {
  const [{ ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp3OutputFormat, Output, Quality }] = await Promise.all([
    import("mediabunny"),
    ensureMp3Encoder(),
  ]);
  throwIfAborted(signal);
  const input = new Input({ source: new BlobSource(video), formats: ALL_FORMATS });
  try {
    const output = new Output({ format: new Mp3OutputFormat(), target: new BufferTarget() });
    const conversion = await Conversion.init({
      input,
      output,
      video: { discard: true },
      audio: { codec: "mp3", quality: new Quality({ bitrate: kbps * 1000 }) },
      showWarnings: false,
    });
    if (!conversion.isValid) {
      // Mediabunny's reason codes help a bug report but mean nothing to the user.
      console.warn("Mediabunny can't convert this sound to MP3:", conversion.discardedTracks.map((t) => t.reason).join(", "));
      throw new OutputUnsupportedError("This browser can't make an MP3 of this sound.");
    }
    conversion.onProgress = (p) => onProgress(p);
    const cancel = () => void conversion.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      throwIfAborted(signal);
      await conversion.execute();
    } catch (e) {
      if (signal.aborted) throw new ExportCanceledError();
      throw e;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
    const bytes = output.target.buffer;
    if (!bytes) throw new Error("The MP3 encoder produced no data.");
    onProgress(1);
    return new Blob([bytes], { type: "audio/mpeg" });
  } finally {
    input.dispose();
  }
}
