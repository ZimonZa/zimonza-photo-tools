/**
 * Video → GIF. The edits run through `exportVideo` into a silent MP4 at the GIF's size; its frames are
 * then decoded at the GIF's frame rate and written with a per-frame palette, looping forever.
 * Mediabunny and the GIF encoder (gifenc, MIT) load only when a GIF is made.
 */
import { EngineUnsupportedError } from "@/lib/video/errors";
import type { VideoInfo } from "@/lib/video/engines/types";
import type { ExportStatus, FallbackAnswer, FallbackQuestion } from "@/lib/video/export";
import { floorEven, MIN_SIDE, resolveFrame, type OutputFrame } from "@/lib/video/frame";
import { toEven } from "@/lib/video/geometry";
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
import { MB, type EditRecipe } from "@/lib/video/recipe";

/** The GIF choices offered, and the size above which the GIF tool warns. */
export const GIF_OPTIONS = {
  fps: [10, 15],
  widths: [320, 480, 640],
  defaultFps: 10,
  defaultWidth: 480,
  warnBytes: 15 * MB,
} as const;

/** Share of the progress bar the edited MP4 fills; the GIF frames fill the rest. */
const EXPORT_SHARE = 0.6;
/** Highest frame rate a GIF is made at (its delays are counted in hundredths of a second). */
const MAX_FPS = 50;
/** Colours in each frame's palette. */
const PALETTE_COLORS = 256;
/** Rough bytes per pixel per frame for video in a GIF (LZW over 256 colours, no dithering). */
const BYTES_PER_PIXEL = 0.5;
/** Each frame's own palette (256 × 3 bytes) plus its descriptor and timing blocks. */
const BYTES_PER_FRAME = 790;
const EPS = 1e-6;

/** Frames in a GIF of this length: one every 1/fps seconds, from 0, while the video lasts (at least one). */
export function gifFrameCount(durationSec: number, fps: number): number {
  return Math.max(1, Math.ceil(durationSec * fps - EPS));
}

/**
 * A rough guess of a GIF's size in bytes, for a warning before it is made. Real files vary a lot
 * with the picture: flat colours shrink well, noise and fine detail don't. Never shrinks as any input grows.
 */
export function estimateGifBytes({
  width,
  height,
  fps,
  durationSec,
}: {
  width: number;
  height: number;
  fps: number;
  durationSec: number;
}): number {
  return Math.round(gifFrameCount(durationSec, fps) * (width * height * BYTES_PER_PIXEL + BYTES_PER_FRAME));
}

/**
 * The output frame that makes the recipe's picture `width` px wide (rounded down to even), keeping its
 * shape and never enlarging it. An exact frame keeps its fit; the others stay "source" frames, so clips
 * of another shape in a merge still get the blurred fit they would in the video.
 */
export function gifFrame(recipe: EditRecipe, info: VideoInfo, width: number): OutputFrame {
  const display = { width: info.width, height: info.height };
  const { base } = resolveFrame(display, recipe.rotate, recipe.crop, recipe.frame);
  const w = Math.min(floorEven(width), base.width);
  if (recipe.frame.kind === "exact") {
    return { kind: "exact", width: w, height: toEven((w * base.height) / base.width), fit: recipe.frame.fit };
  }
  // A cap on the picture's long side that lands its width on exactly `w` (the epsilon beats rounding).
  const picture = resolveFrame(display, recipe.rotate, recipe.crop, { kind: "source", maxLongSide: null }).base;
  const long = Math.max(picture.width, picture.height);
  return { kind: "source", maxLongSide: (long * w) / picture.width + EPS };
}

export interface GifOptions {
  /** Frames per second; `GIF_OPTIONS.fps` lists the choices. */
  fps: number;
  /** Width in px (rounded down to even); never wider than the video. `GIF_OPTIONS.widths` lists the choices. */
  width: number;
  signal?: AbortSignal;
  /** 0..0.6 while the edits are exported, 0.6..1 while the GIF's frames are written. */
  onProgress?(p: number): void;
  onStatus?(s: ExportStatus): void;
  confirmFallback?(f: FallbackQuestion): Promise<FallbackAnswer>;
}

export interface GifResult {
  blob: Blob;
  fileName: string;
  width: number;
  height: number;
  frames: number;
}

export interface GifDeps extends PipelineDeps {
  /** Decodes `video` at `fps` and writes the GIF. Rejects with `ExportCanceledError` when `signal` aborts. */
  encodeGif(
    video: Blob,
    options: { fps: number; signal: AbortSignal; onProgress(p: number): void }
  ): Promise<{ blob: Blob; width: number; height: number; frames: number }>;
}

/**
 * Makes a GIF of the edited video: every edit, picture only, looping forever. Rejects with
 * `EngineUnsupportedError` at once when this browser can't decode the MP4's picture,
 * `ExportCanceledError` when `signal` aborts, `RangeError` for a frame rate or width it can't make, and
 * whatever `exportVideo` rejects with for the edits.
 */
export async function exportGif(recipe: EditRecipe, options: GifOptions, deps?: Partial<GifDeps>): Promise<GifResult> {
  const { fps, width, signal, onProgress, onStatus, confirmFallback } = options;
  if (!(fps > 0 && fps <= MAX_FPS)) throw new RangeError(`A GIF can be made at 1 to ${MAX_FPS} frames per second.`);
  if (!(floorEven(width) >= MIN_SIDE)) throw new RangeError(`A GIF must be at least ${MIN_SIDE} px wide.`);
  throwIfAborted(signal);
  await requireDecoding(deps, "video", "This browser can't make GIFs. Try Chrome, Edge or Safari.");
  throwIfAborted(signal);
  const d = await pipeline(deps);
  const encodeGif = deps?.encodeGif ?? encodeGifFrames;

  const info = await d.probe(recipe.file, probeOptions(onStatus, signal));
  throwIfAborted(signal);
  const video = await d.exportVideo(
    {
      ...recipe,
      muted: true,
      container: "mp4",
      splitSec: null,
      size: { kind: "quality", level: "high" },
      frame: gifFrame(recipe, info, width),
    },
    { signal, onStatus, confirmFallback, onProgress: progressShare(onProgress, 0, EXPORT_SHARE) }
  );
  throwIfAborted(signal);
  const gif = await encodeGif(video.blob, {
    fps,
    signal: signal ?? NEVER_ABORTED,
    onProgress: progressShare(onProgress, EXPORT_SHARE, 1),
  });
  return { ...gif, fileName: `${outputStem(recipe.file.name)}.gif` };
}

/**
 * Decodes `video` with Mediabunny at times i / fps over its length and writes each frame with its own
 * palette (gifenc), a delay of 1000 / fps ms and an endless loop. Browser-only.
 */
export async function encodeGifFrames(
  video: Blob,
  { fps, signal, onProgress }: { fps: number; signal: AbortSignal; onProgress(p: number): void }
): Promise<{ blob: Blob; width: number; height: number; frames: number }> {
  const [{ ALL_FORMATS, BlobSource, CanvasSink, Input }, { GIFEncoder, applyPalette, quantize }] = await Promise.all([
    import("mediabunny"),
    import("gifenc"),
  ]);
  throwIfAborted(signal);
  const input = new Input({ source: new BlobSource(video), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) {
      throw new EngineUnsupportedError("This browser can't read the video's frames to make a GIF.");
    }
    const { displayWidth: width, displayHeight: height } = track;
    const first = await track.getFirstTimestamp();
    const count = gifFrameCount((await track.computeDuration()) - first, fps);
    const times = Array.from({ length: count }, (_, i) => first + i / fps);

    // Frames are copied here to read their pixels from memory rather than the GPU.
    const surface = new OffscreenCanvas(width, height).getContext("2d", { alpha: false, willReadFrequently: true });
    if (!surface) throw new Error("No 2D canvas context.");
    const gif = GIFEncoder();
    const delay = 1000 / fps;
    let frames = 0;
    for await (const wrapped of new CanvasSink(track, { poolSize: 2 }).canvasesAtTimestamps(times)) {
      throwIfAborted(signal);
      // A time with no frame of its own keeps showing the last one.
      if (wrapped) surface.drawImage(wrapped.canvas, 0, 0, width, height);
      const { data } = surface.getImageData(0, 0, width, height);
      const palette = quantize(data, PALETTE_COLORS);
      gif.writeFrame(applyPalette(data, palette), width, height, { palette, delay, repeat: 0 });
      frames++;
      onProgress(frames / count);
    }
    gif.finish();
    return { blob: new Blob([gif.bytesView()], { type: "image/gif" }), width, height, frames };
  } finally {
    input.dispose();
  }
}
