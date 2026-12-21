/**
 * Save a frame of the edited video as a photo. The output time is mapped to its clip and source time
 * (`outputToClipTime`); half a second of that clip from there runs through `exportVideo` as a plain
 * recipe (turn, flips, crop and the output frame), and its first frame is drawn with the text,
 * watermark and fade the engines would put on that moment, then saved as JPEG or PNG.
 */
import { fadeGain } from "@/lib/video/compose-plan";
import type { VideoInfo } from "@/lib/video/engines/types";
import { OutputUnsupportedError } from "@/lib/video/errors";
import type { ExportStatus, FallbackAnswer, FallbackQuestion } from "@/lib/video/export";
import { resolveFrame, type OutputFrame } from "@/lib/video/frame";
import { displaySize } from "@/lib/video/geometry";
import {
  outputStem,
  pipeline,
  probeOptions,
  progressShare,
  requireDecoding,
  throwIfAborted,
  type PipelineDeps,
} from "@/lib/video/outputs/common";
import { outputToClipTime } from "@/lib/video/outputs/time-map";
import { renderOverlayFrame } from "@/lib/video/overlay";
import { planOutput } from "@/lib/video/plan-output";
import { BASE_RECIPE, clipsOf, type EditRecipe, type ImageOverlay, type TextOverlay } from "@/lib/video/recipe";

export type FrameFormat = "jpeg" | "png";

/** JPEG quality of a saved frame. */
export const FRAME_JPEG_QUALITY = 0.92;
/** Seconds of the clip exported around the frame. */
const WINDOW_SEC = 0.5;
/** Px taken off the picture's longer side so the window always re-renders (see `framePlan`). */
const RERENDER_TRIM_PX = 2;
/** Share of the progress bar the window's export fills; drawing the photo fills the rest. */
const EXPORT_SHARE = 0.9;

export interface FramePlan {
  /** A plain recipe: the frame's clip, a short trim from that time, the turn, flips, crop and output frame. */
  recipe: EditRecipe;
  /** Where the frame sits in the exported window, in seconds from its start. */
  offsetSec: number;
  /** The fade's gain (0..1) at that output time. */
  gain: number;
}

/**
 * How to get the output frame at `atOutputSec` (clamped into the output). `infos` describes every clip,
 * clip 1 first. The window plays plainly (one clip, speed 1, no fades or overlay): only its first frame
 * matters, and that is the source frame the export shows then. A merged clip is fitted into clip 1's
 * output frame the way the composer fits it.
 *
 * The window always re-renders. With no crop and the picture's own size (or the blurred fit, which
 * sizes the picture itself), Mediabunny first test-encodes a frame to see whether it may skip
 * re-rendering, and under heavy GPU load that test encode has been seen to never finish. A crop always
 * re-renders, so such a window drops 2 px of the picture's longer side and asks for the same output size
 * and fit by name: the photo stays full size, stretched back by under 0.2% on any picture over 1000 px.
 */
export function framePlan(recipe: EditRecipe, infos: readonly VideoInfo[], atOutputSec: number): FramePlan {
  const at = outputToClipTime(recipe, infos, atOutputSec);
  const clip = clipsOf(recipe)[at.clip];
  const end = Math.min(infos[at.clip].durationSec, at.sec + WINDOW_SEC);
  const start = Math.max(0, Math.min(at.sec, end - WINDOW_SEC));

  let frame: OutputFrame = recipe.frame;
  if (at.clip > 0) {
    const { base } = planOutput(infos[0], { ...recipe, size: { kind: "quality", level: "high" }, splitSec: null }, infos.slice(1));
    // The fit a merged clip of another shape gets (`planOutput`); one of the same shape fills the frame.
    frame = { kind: "exact", ...base, fit: recipe.frame.kind === "exact" ? recipe.frame.fit : "blur" };
  }
  let crop = clip.crop;
  const display = { width: infos[at.clip].width, height: infos[at.clip].height };
  const own = resolveFrame(display, recipe.rotate, crop, frame);
  const picture = displaySize(display, recipe.rotate);
  if (!own.crop && (own.fit === "blur" || (own.base.width === picture.width && own.base.height === picture.height))) {
    const wide = picture.width >= picture.height;
    crop = {
      left: 0,
      top: 0,
      width: picture.width - (wide ? RERENDER_TRIM_PX : 0),
      height: picture.height - (wide ? 0 : RERENDER_TRIM_PX),
    };
    // Same size and fit as before; a same-shape picture (under 1% off) is stretched back, not cut again.
    frame = { kind: "exact", ...own.base, fit: own.fit ?? "cover" };
  }
  return {
    recipe: {
      ...BASE_RECIPE,
      file: clip.file,
      trim: { start, end },
      crop,
      rotate: recipe.rotate,
      flipH: recipe.flipH,
      flipV: recipe.flipV,
      frame,
      muted: true,
      size: { kind: "quality", level: "high" },
      container: "mp4",
    },
    offsetSec: at.sec - start,
    gain: fadeGain(at.outSec, at.totalSec, recipe.fadeInSec, recipe.fadeOutSec),
  };
}

export interface RenderFrameOptions {
  offsetSec: number;
  gain: number;
  text: TextOverlay | null;
  watermark: ImageOverlay | null;
  format: FrameFormat;
}

export interface FrameDeps extends PipelineDeps {
  /** Decodes the frame at `offsetSec` of `video`, draws the overlay and fade on it and encodes the photo. */
  renderFrame(video: Blob, options: RenderFrameOptions): Promise<{ blob: Blob; width: number; height: number }>;
}

export interface GrabFrameOptions {
  signal?: AbortSignal;
  /** 0..0.9 while the window is exported, 1 once the photo is made. */
  onProgress?(p: number): void;
  onStatus?(s: ExportStatus): void;
  confirmFallback?(f: FallbackQuestion): Promise<FallbackAnswer>;
}

/**
 * The photo of the output frame at `atOutputSec`: full output size, every picture edit, the text,
 * watermark and fade. Clamps the time into the output. Rejects with `OutputUnsupportedError` at once when
 * this browser can't decode the window's picture, `ExportCanceledError` when `signal` aborts, and like
 * `exportVideo` for the edits.
 */
export async function grabFrame(
  recipe: EditRecipe,
  atOutputSec: number,
  format: FrameFormat,
  options: GrabFrameOptions = {},
  deps?: Partial<FrameDeps>
): Promise<{ blob: Blob; fileName: string; width: number; height: number }> {
  const { signal, onProgress, onStatus, confirmFallback } = options;
  throwIfAborted(signal);
  await requireDecoding(deps, "video", "This browser can't save frames as photos. Try Chrome, Edge or Safari.");
  throwIfAborted(signal);
  const d = await pipeline(deps);
  const renderFrame = deps?.renderFrame ?? renderFramePhoto;
  const infos: VideoInfo[] = [];
  for (const clip of clipsOf(recipe)) {
    infos.push(await d.probe(clip.file, probeOptions(onStatus, signal)));
    throwIfAborted(signal);
  }
  const plan = framePlan(recipe, infos, atOutputSec);
  const video = await d.exportVideo(plan.recipe, {
    signal,
    onStatus,
    confirmFallback,
    onProgress: progressShare(onProgress, 0, EXPORT_SHARE),
  });
  throwIfAborted(signal);
  const photo = await renderFrame(video.blob, {
    offsetSec: plan.offsetSec,
    gain: plan.gain,
    text: recipe.text,
    watermark: recipe.watermark,
    format,
  });
  throwIfAborted(signal);
  onProgress?.(1);
  return { ...photo, fileName: `${outputStem(recipe.file.name)}-frame.${format === "png" ? "png" : "jpg"}` };
}

/**
 * Decodes the frame showing at `offsetSec` of `video` with Mediabunny, draws the overlay, then the fade
 * as black over everything (the composer's order), and encodes it. Browser-only.
 */
export async function renderFramePhoto(
  video: Blob,
  { offsetSec, gain, text, watermark, format }: RenderFrameOptions
): Promise<{ blob: Blob; width: number; height: number }> {
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import("mediabunny");
  const input = new Input({ source: new BlobSource(video), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) {
      throw new OutputUnsupportedError("This browser can't read the video's frames to save one.");
    }
    const sink = new CanvasSink(track);
    const firstSec = await track.getFirstTimestamp();
    const wrapped = (await sink.getCanvas(firstSec + Math.max(0, offsetSec))) ?? (await sink.getCanvas(firstSec));
    if (!wrapped) throw new Error("The video has no frame to save.");

    const { width, height } = wrapped.canvas;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("No 2D canvas context.");
    ctx.drawImage(wrapped.canvas, 0, 0);
    const overlay = await renderOverlayFrame(text, watermark, { width, height });
    if (overlay) ctx.drawImage(overlay, 0, 0);
    if (gain < 1) {
      ctx.fillStyle = `rgba(0,0,0,${1 - gain})`;
      ctx.fillRect(0, 0, width, height);
    }
    const blob = await canvas.convertToBlob(
      format === "png" ? { type: "image/png" } : { type: "image/jpeg", quality: FRAME_JPEG_QUALITY }
    );
    return { blob, width, height };
  } finally {
    input.dispose();
  }
}
