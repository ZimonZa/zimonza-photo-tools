import { describe, expect, test } from "vitest";
import {
  MIN_PART_SEC,
  OUTPUT_FPS,
  atempoChain,
  buildSegments,
  clampToClipFrames,
  fadeGain,
  needsResample,
  outputFrameTimes,
  partWindows,
  sourceFrameAt,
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

describe("sourceFrameAt: the frame the composer shows at an output time", () => {
  const step = 1 / OUTPUT_FPS;

  test("a re-timed cut off the grid: the grid frame before the cut still shows the first clip", () => {
    // 2.01 s + 3 s at 2×: clip 1 ends at 1.005 s; the grid frame at 1.0 s is clip 1's, at source 2.0 s.
    const segs = buildSegments([{ start: 0, end: 2.01 }, { start: 0, end: 3 }], 2, false, 1);
    const at = sourceFrameAt(segs, 1.01);
    expect(at.clip).toBe(0);
    expect(at.outSec).toBeCloseTo(1, 9);
    expect(at.sec).toBeCloseTo(2, 9);
    // The next grid frame (1.0333 s) is the second clip's.
    const next = sourceFrameAt(segs, 1.04);
    expect(next.clip).toBe(1);
    expect(next.outSec).toBeCloseTo(31 / 30, 9);
    expect(next.sec).toBeCloseTo((31 / 30 - 1.005) * 2, 9);
  });

  test("reverse with a loop: the grid frame before the second play is still the first play's", () => {
    const segs = buildSegments([{ start: 0, end: 4.01 }], 1, true, 2);
    const at = sourceFrameAt(segs, 4.02);
    expect(at.clip).toBe(0);
    expect(at.outSec).toBeCloseTo(4, 9);
    expect(at.sec).toBeCloseTo(0.01, 9);
  });

  test("speed 1: every time shows its own source time, across a cut off the grid", () => {
    const segs = buildSegments([{ start: 0, end: 2.01 }, { start: 0, end: 3 }], 1, false, 1);
    expect(sourceFrameAt(segs, 2.005)).toEqual({ clip: 0, sec: 2.005, outSec: 2.005 });
    const after = sourceFrameAt(segs, 2.02);
    expect(after.clip).toBe(1);
    expect(after.outSec).toBe(2.02);
    expect(after.sec).toBeCloseTo(0.01, 9);
  });

  test("re-timed end: the last frame painted on the grid, not one step earlier", () => {
    // 10.02 s at 2× is 5.01 s; the grid frame at 5.0 s (source 10.0 s) is the last one painted.
    const segs = buildSegments([{ start: 0, end: 10.02 }], 2, false, 1);
    for (const t of [5.0, 5.009, 5.01, 99, Number.POSITIVE_INFINITY]) {
      const at = sourceFrameAt(segs, t);
      expect(at.outSec).toBeCloseTo(5, 9);
      expect(at.sec).toBeCloseTo(10, 9);
    }
  });

  test("speed 1 end: the source's very last frame, whatever its frame rate", () => {
    const segs = buildSegments([{ start: 0, end: 10 }], 1, false, 1);
    for (const t of [10, 99, Number.POSITIVE_INFINITY]) {
      const at = sourceFrameAt(segs, t);
      expect(at.sec).toBeLessThan(10);
      expect(at.sec).toBeCloseTo(10, 5);
      expect(at.outSec).toBeCloseTo(10 - step, 9);
    }
    // Just inside the end is still that moment of the source.
    expect(sourceFrameAt(segs, 9.99)).toMatchObject({ sec: 9.99, outSec: 9.99 });
  });

  test("before the start, -Infinity and NaN are the first frame", () => {
    const plain = buildSegments([{ start: 1, end: 5 }], 1, false, 1);
    for (const t of [-1, Number.NEGATIVE_INFINITY, Number.NaN]) {
      expect(sourceFrameAt(plain, t)).toEqual({ clip: 0, sec: 1, outSec: 0 });
    }
    const reversed = buildSegments([{ start: 0, end: 4 }], 1, true, 1);
    const first = sourceFrameAt(reversed, -1);
    expect(first.outSec).toBe(0);
    expect(first.sec).toBeLessThan(4);
    expect(first.sec).toBeCloseTo(4, 5);
  });

  test("a sliver too short for a grid step never shows", () => {
    // Out: clip 1 [0, 0.505), clip 2 [0.505, 0.515) with no grid step, clip 3 from 0.515 s.
    const segs = buildSegments([{ start: 0, end: 1.01 }, { start: 0, end: 0.02 }, { start: 0, end: 1 }], 2, false, 1);
    expect(sourceFrameAt(segs, 0.51)).toMatchObject({ clip: 0 });
    expect(sourceFrameAt(segs, 0.52)).toMatchObject({ clip: 0 });
    const third = sourceFrameAt(segs, 0.534);
    expect(third.clip).toBe(2);
    expect(third.outSec).toBeCloseTo(16 / 30, 9);
  });

  test("on a re-timed timeline it picks exactly the grid frames outputFrameTimes paints", () => {
    const ranges = [{ start: 0.13, end: 2.21 }, { start: 0.5, end: 1.37 }, { start: 0, end: 3.07 }];
    for (const speed of [0.5, 1.5, 2, 3]) {
      for (const reverse of [false, true]) {
        const segs = buildSegments(ranges, speed, reverse, 2);
        for (const seg of segs) {
          for (const t of outputFrameTimes(seg)) {
            for (const probe of [t, t + step / 2]) {
              const at = sourceFrameAt(segs, probe);
              expect(at.clip).toBe(seg.clip);
              expect(at.outSec).toBeCloseTo(t, 9);
              const want = Math.min(Math.max(sourceTimeAt(seg, t), seg.srcStart), seg.srcEnd - 1e-6);
              expect(at.sec).toBeCloseTo(want, 9);
            }
          }
        }
      }
    }
    // Reverse alone (speed 1) is re-timed too.
    const [rev] = buildSegments([{ start: 0, end: 4 }], 1, true, 1);
    expect(sourceFrameAt([rev], 1.01).outSec).toBeCloseTo(1, 9);
  });
});

describe("clampToClipFrames: a time kept on a frame of one clip", () => {
  const ranges = [
    { start: 0, end: 10.01 },
    { start: 5, end: 25 },
  ];

  test("each clip's own edges, at any speed, reversed or looped, show that clip", () => {
    for (const speed of [1, 1.5, 2]) {
      for (const reverse of [false, true]) {
        for (const loop of [1, 2]) {
          const segs = buildSegments(ranges, speed, reverse, loop);
          for (const clip of [0, 1]) {
            const own = segs.find((s) => s.clip === clip)!;
            for (const t of [own.outStart, own.outEnd]) {
              const kept = clampToClipFrames(segs, clip, t);
              const label = `speed ${speed}, reverse ${reverse}, loop ${loop}, clip ${clip + 1} at ${t}`;
              expect(sourceFrameAt(segs, kept).clip, label).toBe(clip);
              expect(Math.abs(kept - t), label).toBeLessThanOrEqual(1 / OUTPUT_FPS + 1e-6);
            }
          }
        }
      }
    }
  });

  test("a time inside the clip is kept; a sliver with no frame, or a missing clip, keeps it too", () => {
    const segs = buildSegments(ranges, 1.5, false, 1);
    expect(clampToClipFrames(segs, 1, 10)).toBe(10);
    expect(clampToClipFrames(segs, 0, 3.3)).toBe(3.3);
    expect(clampToClipFrames(segs, 2, 3.3)).toBe(3.3);
    // 0.01 s at 2× lasts 5 ms: no grid frame is its own.
    const sliver = buildSegments([{ start: 0, end: 1.01 }, { start: 0, end: 0.01 }, { start: 0, end: 1 }], 2, false, 1);
    expect(clampToClipFrames(sliver, 1, 0.5)).toBe(0.5);
  });
});
