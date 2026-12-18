/**
 * Save a frame of the edited video as a photo. The output time is mapped to its clip and source time
 * (`outputToClipTime`); half a second of that clip from there runs through `exportVideo` as a plain
 * recipe (turn, flips, crop and the output frame), and its first frame is drawn with the text,
 * watermark and fade the engines would put on that moment, then saved as JPEG or PNG.
 */
import { fadeGain } from "@/lib/video/compose-plan";
import type { VideoInfo } from "@/lib/video/engines/types";
import { EngineUnsupportedError } from "@/lib/video/errors";
import type { OutputFrame } from "@/lib/video/frame";
import { outputStem, pipeline, type PipelineDeps } from "@/lib/video/outputs/common";
import { outputToClipTime } from "@/lib/video/outputs/time-map";
import { renderOverlayFrame } from "@/lib/video/overlay";
import { planOutput } from "@/lib/video/plan-output";
import { BASE_RECIPE, clipsOf, type EditRecipe, type ImageOverlay, type TextOverlay } from "@/lib/video/recipe";

export type FrameFormat = "jpeg" | "png";

/** JPEG quality of a saved frame. */
export const FRAME_JPEG_QUALITY = 0.92;
/** Seconds of the clip exported around the frame. */
const WINDOW_SEC = 0.5;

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
  return {
    recipe: {
      ...BASE_RECIPE,
      file: clip.file,
      trim: { start, end },
      crop: clip.crop,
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

/**
 * The photo of the output frame at `atOutputSec`: full output size, every picture edit, the text,
 * watermark and fade. Clamps the time into the output. Rejects like `exportVideo` for the edits.
 */
export async function grabFrame(
  recipe: EditRecipe,
  atOutputSec: number,
  format: FrameFormat,
  deps?: Partial<FrameDeps>
): Promise<{ blob: Blob; fileName: string; width: number; height: number }> {
  const d = await pipeline(deps);
  const renderFrame = deps?.renderFrame ?? renderFramePhoto;
  const infos: VideoInfo[] = [];
  for (const clip of clipsOf(recipe)) infos.push(await d.probe(clip.file));
  const plan = framePlan(recipe, infos, atOutputSec);
  const video = await d.exportVideo(plan.recipe, {});
  const photo = await renderFrame(video.blob, {
    offsetSec: plan.offsetSec,
    gain: plan.gain,
    text: recipe.text,
    watermark: recipe.watermark,
    format,
  });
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
      throw new EngineUnsupportedError("This browser can't read the video's frames to save one.");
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
