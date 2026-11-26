import { InvalidTrimError } from "@/lib/video/errors";
import { baseName } from "@/lib/utils";
import type { CropRect, OutputFrame } from "@/lib/video/frame";
import type { Rotation } from "@/lib/video/geometry";

/** Video sizes use decimal megabytes so results also fit forms that count 1 MB = 1,048,576 bytes. */
export const MB = 1_000_000;

/** Shortest trimmed clip we accept, in seconds. */
const MIN_TRIM_SECONDS = 0.1;

export type QualityLevel = "high" | "balanced" | "small";

/** Seconds, in source time. */
export interface TrimRange {
  start: number;
  end: number;
}

export type SizeMode =
  | { kind: "quality"; level: QualityLevel }
  | { kind: "target"; bytes: number };

export type Container = "mp4" | "webm";

/** One clip of a merge: its own file, trim and crop (crop is in display px, after rotation). */
export interface ClipEdit {
  file: File;
  trim: TrimRange | null;
  crop: CropRect | null;
}

export type OverlayAnchor =
  | "top-left"
  | "top"
  | "top-right"
  | "left"
  | "center"
  | "right"
  | "bottom-left"
  | "bottom"
  | "bottom-right";

/** A named spot, or the overlay's centre as 0..1 fractions of the frame. */
export type OverlayPosition = { anchor: OverlayAnchor } | { x: number; y: number };

/** Text drawn over the whole output. `sizePct` is font px as % of the frame's short side; `color` is `#rrggbb`. */
export interface TextOverlay {
  text: string;
  sizePct: number;
  color: string;
  box: boolean;
  position: OverlayPosition;
}

/** An image drawn over the whole output, `widthPct` of the frame width. */
export interface ImageOverlay {
  image: Blob;
  widthPct: number;
  opacity: number;
  position: OverlayPosition;
}

/** Limits for the timeline edits; the one place they live. */
export const EDIT_LIMITS = {
  minSpeed: 0.25,
  maxSpeed: 4,
  maxLoop: 10,
  maxVolume: 3,
  minFadeSec: 0.5,
  maxFadeSec: 3,
  maxClips: 10,
  minSplitSec: 5,
  reverseMaxSec: 180,
  maxTextLength: 200,
} as const;

/** Everything the engine needs to produce one output file. Crop is in display px, after rotation. */
export interface EditRecipe {
  file: File;
  trim: TrimRange | null;
  muted: boolean;
  size: SizeMode;
  /** Clockwise turn applied on top of the file's own rotation. */
  rotate: Rotation;
  flipH: boolean;
  flipV: boolean;
  crop: CropRect | null;
  frame: OutputFrame;
  container: Container;
  /** Clips 2..n of a merge, in order. Clip 1 stays `file`/`trim`/`crop`. */
  moreClips: ClipEdit[];
  speed: number;
  reverse: boolean;
  /** Plays of the whole result; 1 = once. */
  loop: number;
  /** 1 = unchanged. */
  volume: number;
  fadeInSec: number;
  fadeOutSec: number;
  text: TextOverlay | null;
  watermark: ImageOverlay | null;
  /** Length of each output part in seconds; null = one file. */
  splitSec: number | null;
}

/** A recipe that changes nothing but the quality; spread it and override what a caller edits. */
export const BASE_RECIPE: Omit<EditRecipe, "file"> = {
  trim: null,
  muted: false,
  size: { kind: "quality", level: "balanced" },
  rotate: 0,
  flipH: false,
  flipV: false,
  crop: null,
  frame: { kind: "source", maxLongSide: null },
  container: "mp4",
  moreClips: [],
  speed: 1,
  reverse: false,
  loop: 1,
  volume: 1,
  fadeInSec: 0,
  fadeOutSec: 0,
  text: null,
  watermark: null,
  splitSec: null,
};

/** All clips of a recipe in order: clip 1 (`file`/`trim`/`crop`), then `moreClips`. */
export function clipsOf(r: EditRecipe): ClipEdit[] {
  return [{ file: r.file, trim: r.trim, crop: r.crop }, ...r.moreClips];
}

/** The inverse of `clipsOf`. Throws when `clips` is empty. */
export function withClips(r: EditRecipe, clips: ClipEdit[]): EditRecipe {
  if (clips.length === 0) throw new Error("A recipe needs at least one clip.");
  const [first, ...rest] = clips;
  return { ...r, file: first.file, trim: first.trim, crop: first.crop, moreClips: rest };
}

/**
 * True when the recipe needs the timeline composer: a merge, speed, reverse, loop, volume, fade,
 * text or watermark. A split alone is not a timeline edit; each part runs as a plain trim.
 */
export function isTimelineRecipe(r: EditRecipe): boolean {
  return (
    r.moreClips.length > 0 ||
    r.speed !== BASE_RECIPE.speed ||
    r.reverse ||
    r.loop !== BASE_RECIPE.loop ||
    r.volume !== BASE_RECIPE.volume ||
    r.fadeInSec !== 0 ||
    r.fadeOutSec !== 0 ||
    r.text !== null ||
    r.watermark !== null
  );
}

/**
 * Clamp a trim range to the clip. Returns `null` when it covers the whole clip.
 * Throws `InvalidTrimError` when what's left is shorter than 0.1 s.
 */
export function normalizeTrim(trim: TrimRange | null, durationSec: number): TrimRange | null {
  if (!trim) return null;
  const start = Math.max(0, trim.start);
  const end = Math.min(durationSec, trim.end);
  if (end - start < MIN_TRIM_SECONDS - 1e-9) throw new InvalidTrimError();
  if (start === 0 && end === durationSec) return null;
  return { start, end };
}

/** "Trip.MOV" -> "Trip-zimonza.mp4"; with a part number, "Trip-zimonza-part2.mp4". */
export function outputFileName(inputName: string, ext: Container, part?: number): string {
  const stem = baseName(inputName) || "video";
  return `${stem}-zimonza${part === undefined ? "" : `-part${part}`}.${ext}`;
}
