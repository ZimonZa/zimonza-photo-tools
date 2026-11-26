import type { TrimRange } from "./recipe";

/** One played piece of a clip on the output timeline. Source times are clip-relative, output times absolute. */
export interface Segment {
  clip: number;
  srcStart: number;
  srcEnd: number;
  outStart: number;
  outEnd: number;
  speed: number;
  reverse: boolean;
}

/** Constant frame rate of any resampled (sped-up or reversed) output. */
export const OUTPUT_FPS = 30;
/** A split remainder shorter than this joins the previous part. */
export const MIN_PART_SEC = 1;

const MIN_PIECE_SEC = 0.001;

/**
 * Builds the output timeline from one range per clip (merge order).
 * Reverse plays the last clip first, each backwards; loop repeats the whole sequence.
 */
export function buildSegments(ranges: TrimRange[], speed: number, reverse: boolean, loop: number): Segment[] {
  const order = ranges.map((_, i) => i);
  if (reverse) order.reverse();
  const segments: Segment[] = [];
  let t = 0;
  for (let play = 0; play < Math.max(1, loop); play++) {
    for (const clip of order) {
      const { start, end } = ranges[clip];
      const outEnd = t + (end - start) / speed;
      segments.push({ clip, srcStart: start, srcEnd: end, outStart: t, outEnd, speed, reverse });
      t = outEnd;
    }
  }
  return segments;
}

/**
 * The clip-relative source time shown at an absolute output time.
 * For a reversed segment, at `outStart` this is the exclusive `srcEnd`; engines should sample
 * slightly inside, at `min(t, srcEnd - epsilon)`.
 */
export function sourceTimeAt(seg: Segment, outSec: number): number {
  const d = (outSec - seg.outStart) * seg.speed;
  return seg.reverse ? seg.srcEnd - d : seg.srcStart + d;
}

/** Cuts each segment to the window (absolute output seconds), cutting its source range to match. */
export function windowSegments(segments: Segment[], window: TrimRange): Segment[] {
  const out: Segment[] = [];
  for (const seg of segments) {
    const o0 = Math.max(seg.outStart, window.start);
    const o1 = Math.min(seg.outEnd, window.end);
    if (o1 - o0 < MIN_PIECE_SEC) continue;
    const clamp = (t: number) => Math.min(seg.srcEnd, Math.max(seg.srcStart, t));
    const at = (o: number) =>
      o === seg.outStart ? (seg.reverse ? seg.srcEnd : seg.srcStart)
      : o === seg.outEnd ? (seg.reverse ? seg.srcStart : seg.srcEnd)
      : clamp(sourceTimeAt(seg, o));
    const a = at(o0);
    const b = at(o1);
    out.push({ ...seg, srcStart: Math.min(a, b), srcEnd: Math.max(a, b), outStart: o0, outEnd: o1 });
  }
  return out;
}

/** True when the segment's frames must be re-timed (speed change or reverse). */
export function needsResample(seg: Segment): boolean {
  return seg.speed !== 1 || seg.reverse;
}

/**
 * Absolute output times of the frames of a resampled segment, on one global grid of k / fps, so the
 * rate stays constant across adjacent segments and window cuts. A sliver under one step may have none.
 */
export function outputFrameTimes(seg: Segment, fps = OUTPUT_FPS): number[] {
  const times: number[] = [];
  for (let k = Math.ceil(seg.outStart * fps - 1e-6); k / fps < seg.outEnd - 1e-6; k++) times.push(k / fps + 0);
  return times;
}

/**
 * Part windows over the output; every part is at most splitSec. When the remainder after the last full
 * part is under MIN_PART_SEC, that part and the remainder share their combined length evenly.
 */
export function partWindows(totalSec: number, splitSec: number | null): TrimRange[] {
  if (splitSec === null || splitSec <= 0 || splitSec >= totalSec) return [{ start: 0, end: totalSec }];
  const parts: TrimRange[] = [];
  let start = 0;
  while (totalSec - start > splitSec) {
    if (totalSec - start - splitSec < MIN_PART_SEC) {
      const mid = start + (totalSec - start) / 2;
      parts.push({ start, end: mid });
      start = mid;
      break;
    }
    parts.push({ start, end: start + splitSec });
    start += splitSec;
  }
  parts.push({ start, end: totalSec });
  return parts;
}

/** Linear fade gain (0..1) at a whole-output time (not a part-window time), for the picture and the sound. */
export function fadeGain(outSec: number, totalSec: number, fadeInSec: number, fadeOutSec: number): number {
  let g = 1;
  if (fadeInSec > 0) g = Math.min(g, outSec / fadeInSec);
  if (fadeOutSec > 0) g = Math.min(g, (totalSec - outSec) / fadeOutSec);
  return Math.min(1, Math.max(0, g));
}

/** ffmpeg atempo factors (each within 0.5..2) whose product is the speed. Empty for 1. */
export function atempoChain(speed: number): number[] {
  const chain: number[] = [];
  let rest = speed;
  while (rest > 2) {
    chain.push(2);
    rest /= 2;
  }
  while (rest < 0.5) {
    chain.push(0.5);
    rest /= 0.5;
  }
  if (Math.abs(rest - 1) > 1e-9) chain.push(rest);
  return chain;
}
