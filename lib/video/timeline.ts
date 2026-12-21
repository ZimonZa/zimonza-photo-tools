/** Timeline math for the trim editor and the clip strip. Times are seconds, x is pixels along the track. */
import type { EditRecipe, TrimRange } from "@/lib/video/recipe";

/** Shortest trim the handles can be dragged to, in seconds. */
const MIN_TRIM = 0.1;

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);

export function timeToX(t: number, durationSec: number, widthPx: number): number {
  return durationSec > 0 ? (t / durationSec) * widthPx : 0;
}

/** The time under pixel `x`, clamped to the clip. */
export function xToTime(x: number, durationSec: number, widthPx: number): number {
  return widthPx > 0 ? clamp((x / widthPx) * durationSec, 0, durationSec) : 0;
}

/** Move one trim handle to `t`, keeping at least 0.1 s between the handles and both inside the clip. */
export function dragTrim(trim: TrimRange, handle: "start" | "end", t: number, durationSec: number): TrimRange {
  if (handle === "start") return { start: clamp(t, 0, Math.max(0, trim.end - MIN_TRIM)), end: trim.end };
  return { start: trim.start, end: clamp(t, Math.min(durationSec, trim.start + MIN_TRIM), durationSec) };
}

/**
 * A trim range as the store keeps it: on a 0.01 s grid (integer centiseconds divided by 100), at least
 * 10 centiseconds long, and `null` when it covers the whole clip. When the gap is too small, the handle
 * that was not just moved (`moved`) stays put and the moved one is pushed back. An end at the clip end is
 * stored as exactly `durationSec`.
 */
export function trimOrNull(trim: TrimRange, durationSec: number, moved: "start" | "end" = "end"): TrimRange | null {
  const minCs = Math.round(MIN_TRIM * 100);
  const durationCs = durationSec * 100;
  let s = Math.max(0, Math.round(trim.start * 100));
  let e = Math.round(trim.end * 100);
  const atEnd = e >= durationCs - 0.5;
  if (atEnd) e = durationCs;
  if (e - s < minCs) {
    if (moved === "start") s = Math.max(0, Math.floor(e - minCs + 1e-9));
    else e = Math.min(durationCs, s + minCs);
  }
  if (e >= durationCs - 0.5) {
    e = durationCs;
    s = Math.min(s, Math.max(0, Math.floor(durationCs - minCs + 1e-9)));
  }
  const start = s / 100;
  const end = e >= durationCs ? durationSec : e / 100;
  return start <= 0 && end >= durationSec ? null : { start, end };
}

/** "0:08.6", "1:02.0", "12:05.3". */
export function formatTime(sec: number): string {
  const tenths = Math.round(Math.max(0, sec) * 10);
  const minutes = Math.floor(tenths / 600);
  const seconds = ((tenths % 600) / 10).toFixed(1).padStart(4, "0");
  return `${minutes}:${seconds}`;
}

/** The part of a clip that plays: the trim kept inside the clip, or the whole clip. */
function playedRange(trim: TrimRange | null, durationSec: number): TrimRange {
  const start = clamp(trim?.start ?? 0, 0, durationSec);
  return { start, end: clamp(trim?.end ?? durationSec, start, durationSec) };
}

/** Length in seconds of one clip's result: the played range divided by the speed, times the plays. */
export function outputLength(recipe: Pick<EditRecipe, "trim" | "speed" | "loop">, durationSec: number): number {
  const { start, end } = playedRange(recipe.trim, durationSec);
  const speed = recipe.speed > 0 ? recipe.speed : 1;
  return ((end - start) / speed) * Math.max(1, recipe.loop);
}

/** One clip of a merge, for the timeline math: its trim (null = the whole clip) and its own length. */
export interface TimelineClip {
  trim: TrimRange | null;
  durationSec: number;
}

/** Seconds of a clip that play: its trim kept inside the clip, or the whole clip. */
export function playedLength(clip: TimelineClip): number {
  const { start, end } = playedRange(clip.trim, clip.durationSec);
  return end - start;
}

/**
 * Clip `index`'s place in a merged result, in output seconds: where its played part starts
 * (`offsetSec`, in the first play of a loop; reverse plays the later clips first) and the whole
 * result's length (`totalSec`, after speed and loop). With one clip: 0 and its `outputLength`.
 */
export function clipPlacement(
  clips: readonly TimelineClip[],
  timing: Pick<EditRecipe, "speed" | "reverse" | "loop">,
  index: number
): { offsetSec: number; totalSec: number } {
  const speed = timing.speed > 0 ? timing.speed : 1;
  const lengths = clips.map(playedLength);
  const before = lengths.reduce((sum, len, i) => ((timing.reverse ? i > index : i < index) ? sum + len : sum), 0);
  const all = lengths.reduce((sum, len) => sum + len, 0);
  return { offsetSec: before / speed, totalSec: (all / speed) * Math.max(1, timing.loop) };
}

/** A copy of `list` with the item at `from` moved to `to`; the items between shift by one. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const out = list.slice();
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

/** Where the item at `index` sits after `moveItem(list, from, to)`. */
export function indexAfterMove(index: number, from: number, to: number): number {
  if (index === from) return to;
  if (from < index && index <= to) return index - 1;
  if (to <= index && index < from) return index + 1;
  return index;
}

/**
 * Where the frame at `clipTime` (the clip's own seconds) plays in one clip's result: after the
 * trim, the speed and reverse, in the first play of a loop. Times outside the trim count as its
 * nearest end.
 */
export function clipToOutputTime(
  recipe: Pick<EditRecipe, "trim" | "speed" | "reverse">,
  durationSec: number,
  clipTime: number
): number {
  const { start, end } = playedRange(recipe.trim, durationSec);
  const speed = recipe.speed > 0 ? recipe.speed : 1;
  const t = clamp(clipTime, start, end);
  return (recipe.reverse ? end - t : t - start) / speed;
}
