import { describe, expect, test } from "vitest";
import {
  MIN_PART_SEC,
  OUTPUT_FPS,
  atempoChain,
  buildSegments,
  fadeGain,
  needsResample,
  outputFrameTimes,
  partWindows,
  sourceTimeAt,
  windowSegments,
} from "./compose-plan";

describe("compose-plan", () => {
  test("segments follow merge order and loop", () => {
    const segs = buildSegments([{ start: 0, end: 4 }, { start: 1, end: 3 }], 1, false, 2);
    expect(segs).toHaveLength(4);
    expect(segs.map((s) => s.outStart)).toEqual([0, 4, 6, 10]);
    expect(segs[3].outEnd).toBe(12);
    expect(segs.map((s) => s.clip)).toEqual([0, 1, 0, 1]);
  });

  test("speed divides output length", () => {
    const [seg] = buildSegments([{ start: 0, end: 8 }], 2, false, 1);
    expect(seg.outEnd).toBe(4);
    expect(needsResample(seg)).toBe(true);
  });

  test("reverse plays the last clip first, each backwards", () => {
    const segs = buildSegments([{ start: 0, end: 4 }, { start: 0, end: 2 }], 1, true, 1);
    expect(segs[0].clip).toBe(1);
    expect(segs[0].reverse).toBe(true);
    expect(sourceTimeAt(segs[0], segs[0].outStart)).toBe(2);
    expect(sourceTimeAt(segs[0], segs[0].outEnd)).toBe(0);
  });

  test("windowSegments cuts pieces and their source ranges", () => {
    const [fast] = buildSegments([{ start: 0, end: 8 }], 2, false, 1);
    const [w] = windowSegments([fast], { start: 1, end: 3 });
    expect([w.srcStart, w.srcEnd, w.outStart, w.outEnd]).toEqual([2, 6, 1, 3]);
    const [rev] = buildSegments([{ start: 0, end: 8 }], 1, true, 1);
    const [r] = windowSegments([rev], { start: 2, end: 4 });
    expect([r.srcStart, r.srcEnd]).toEqual([4, 6]);
    expect(sourceTimeAt(r, 2)).toBe(6);
    expect(windowSegments([fast], { start: 5, end: 6 })).toEqual([]);
  });

  test("outputFrameTimes are 30 fps over the segment", () => {
    const [seg] = buildSegments([{ start: 0, end: 1 }], 1, false, 1);
    const times = outputFrameTimes(seg);
    expect(OUTPUT_FPS).toBe(30);
    expect(times).toHaveLength(30);
    expect(times[0]).toBe(0);
    expect(times[1]).toBeCloseTo(1 / 30, 9);
  });

  test("partWindows joins a remainder under MIN_PART_SEC to the last part", () => {
    expect(MIN_PART_SEC).toBe(1);
    expect(partWindows(200, 90)).toEqual([{ start: 0, end: 90 }, { start: 90, end: 180 }, { start: 180, end: 200 }]);
    expect(partWindows(180.5, 90)).toEqual([{ start: 0, end: 90 }, { start: 90, end: 135.25 }, { start: 135.25, end: 180.5 }]);
    expect(partWindows(60, null)).toEqual([{ start: 0, end: 60 }]);
    expect(partWindows(60, 90)).toEqual([{ start: 0, end: 60 }]);
    for (const total of [90.2, 90.5, 180.9, 271, 200, 180]) {
      const parts = partWindows(total, 90);
      expect(parts[0].start).toBe(0);
      expect(parts[parts.length - 1].end).toBe(total);
      for (const p of parts) {
        expect(p.end - p.start).toBeLessThanOrEqual(90 + 1e-9);
        expect(p.end - p.start).toBeGreaterThanOrEqual(MIN_PART_SEC);
      }
    }
  });

  test("fadeGain ramps in and out", () => {
    expect(fadeGain(0, 10, 1, 1)).toBe(0);
    expect(fadeGain(0.5, 10, 1, 1)).toBe(0.5);
    expect(fadeGain(5, 10, 1, 1)).toBe(1);
    expect(fadeGain(9.5, 10, 1, 1)).toBe(0.5);
    expect(fadeGain(0, 10, 0, 0)).toBe(1);
    expect(fadeGain(10, 10, 0, 0)).toBe(1);
  });

  test("atempoChain stays in ffmpeg's range", () => {
    expect(atempoChain(4)).toEqual([2, 2]);
    expect(atempoChain(0.25)).toEqual([0.5, 0.5]);
    expect(atempoChain(1)).toEqual([]);
    const c = atempoChain(3);
    expect(c.reduce((a, b) => a * b, 1)).toBeCloseTo(3, 9);
    for (const f of c) {
      expect(f).toBeGreaterThanOrEqual(0.5);
      expect(f).toBeLessThanOrEqual(2);
    }
  });

  test("frame times sit on one global 30 fps grid", () => {
    const [a, b] = [
      { clip: 0, srcStart: 0, srcEnd: 1.01, outStart: 0, outEnd: 1.01, speed: 1, reverse: false },
      { clip: 1, srcStart: 0, srcEnd: 1, outStart: 1.01, outEnd: 2.01, speed: 1, reverse: false },
    ];
    const ta = outputFrameTimes(a);
    const tb = outputFrameTimes(b);
    expect(ta).toHaveLength(31);
    const all = [...ta, ...tb];
    for (let i = 1; i < all.length; i++) expect(all[i] - all[i - 1]).toBeCloseTo(1 / 30, 9);
    expect(tb[0]).toBeCloseTo(31 / 30, 9);
    const [w] = windowSegments([a], { start: 0.5, end: 0.9 });
    for (const t of outputFrameTimes(w)) expect(Math.abs(t * 30 - Math.round(t * 30))).toBeLessThan(1e-6);
  });

  test("window over a whole segment leaves the source range exact", () => {
    for (const speed of [0.3, 3.7]) {
      for (const reverse of [false, true]) {
        const [seg] = buildSegments([{ start: 0.7, end: 9.3 }], speed, reverse, 1);
        const [w] = windowSegments([seg], { start: 0, end: seg.outEnd });
        expect([w.srcStart, w.srcEnd]).toEqual([0.7, 9.3]);
      }
    }
  });

  test("speed with reverse windows consistently, and boundary windows leave no sliver", () => {
    const [rev] = buildSegments([{ start: 0, end: 8 }], 2, true, 1);
    const [w] = windowSegments([rev], { start: 1, end: 3 });
    expect([w.srcStart, w.srcEnd]).toEqual([2, 6]);
    expect(sourceTimeAt(w, 1)).toBe(6);
    const segs = buildSegments([{ start: 0, end: 4 }, { start: 0, end: 4 }], 1, false, 1);
    const win = windowSegments(segs, { start: 4, end: 8 });
    expect(win).toHaveLength(1);
    expect(win[0].clip).toBe(1);
  });

  test("atempoChain product and range for awkward speeds", () => {
    for (const s of [0.3, 3.7, 1.01, 2]) {
      const c = atempoChain(s);
      expect(Math.abs(c.reduce((a, b) => a * b, 1) - s)).toBeLessThan(1e-9);
      for (const f of c) {
        expect(f).toBeGreaterThanOrEqual(0.5);
        expect(f).toBeLessThanOrEqual(2);
      }
    }
  });
});
