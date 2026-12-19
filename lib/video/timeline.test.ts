import { describe, expect, test } from "vitest";
import { normalizeTrim } from "@/lib/video/recipe";
import { clipToOutputTime, dragTrim, formatTime, outputLength, trimOrNull, timeToX, xToTime } from "@/lib/video/timeline";

describe("timeline", () => {
  test("time and x map both ways, clamped", () => {
    expect(timeToX(15, 60, 600)).toBe(150);
    expect(xToTime(150, 60, 600)).toBe(15);
    expect(xToTime(-5, 60, 600)).toBe(0);
    expect(xToTime(900, 60, 600)).toBe(60);
  });

  test("dragTrim keeps 0.1 s and stays inside the clip", () => {
    expect(dragTrim({ start: 10, end: 20 }, "start", 25, 60)).toEqual({ start: 19.9, end: 20 });
    expect(dragTrim({ start: 10, end: 20 }, "end", 5, 60)).toEqual({ start: 10, end: 10.1 });
    expect(dragTrim({ start: 10, end: 20 }, "end", 99, 60)).toEqual({ start: 10, end: 60 });
    expect(dragTrim({ start: 10, end: 20 }, "start", -3, 60)).toEqual({ start: 0, end: 20 });
  });

  test("trimOrNull rounds to 0.01 s and drops a trim that covers the whole clip", () => {
    expect(trimOrNull({ start: 0, end: 4.036 }, 4.036)).toBeNull();
    expect(trimOrNull({ start: 0.004, end: 4.04 }, 4.036)).toBeNull();
    expect(trimOrNull({ start: 1.2349, end: 2.5 }, 4.036)).toEqual({ start: 1.23, end: 2.5 });
    expect(trimOrNull({ start: 0, end: 3.9 }, 4.036)).toEqual({ start: 0, end: 3.9 });
  });

  test("a trim at the minimum gap is never rejected, from either handle and both key directions", () => {
    const duration = 60;
    const centis = (t: number) => Math.round(t * 100);
    for (let i = 0; i < 500; i++) {
      const x = (i / 499) * duration + (i % 7) * 0.0013;
      // Drag the end handle down onto the start, and the start handle up onto the end.
      const a = dragTrim({ start: centis(x) / 100, end: duration }, "end", 0, duration);
      const b = dragTrim({ start: 0, end: centis(x) / 100 || 0.1 }, "start", duration, duration);
      const keysEnd = dragTrim({ start: centis(x) / 100, end: duration }, "end", 0, duration);
      for (const [trim, moved] of [[a, "end"], [b, "start"], [keysEnd, "end"]] as const) {
        const stored = trimOrNull(trim, duration, moved);
        if (stored) {
          expect(centis(stored.end) - centis(stored.start)).toBeGreaterThanOrEqual(10);
          expect(() => normalizeTrim(stored, duration)).not.toThrow();
        }
      }
      // Arrow keys against the other handle: one 0.1 s step past the gap.
      const start = centis(x) / 100;
      const stepped = trimOrNull(dragTrim({ start, end: start + 0.1 }, "end", start + 0.1 - 0.1, duration), duration, "end");
      if (stepped) expect(() => normalizeTrim(stepped, duration)).not.toThrow();
      const steppedStart = trimOrNull(dragTrim({ start, end: start + 0.1 }, "start", start + 0.1, duration), duration, "start");
      if (steppedStart) expect(() => normalizeTrim(steppedStart, duration)).not.toThrow();
    }
  });

  test("trimOrNull keeps the gap valid on the centisecond grid and near the clip end", () => {
    expect(trimOrNull({ start: 0.2, end: 0.3 }, 60, "end")).toEqual({ start: 0.2, end: 0.3 });
    expect(trimOrNull({ start: 0.2, end: 0.25 }, 60, "end")).toEqual({ start: 0.2, end: 0.3 });
    expect(trimOrNull({ start: 0.2, end: 0.25 }, 60, "start")).toEqual({ start: 0.15, end: 0.25 });
    const nearEnd = trimOrNull({ start: 3.99, end: 4.036 }, 4.036, "start")!;
    expect(nearEnd.end).toBe(4.036);
    expect(nearEnd.end - nearEnd.start).toBeGreaterThanOrEqual(0.1 - 1e-9);
  });

  test("formatTime shows minutes:seconds with one decimal", () => {
    expect(formatTime(8.64)).toBe("0:08.6");
    expect(formatTime(62)).toBe("1:02.0");
    expect(formatTime(725.3)).toBe("12:05.3");
  });
});

describe("outputLength", () => {
  const plain = { trim: null, speed: 1, loop: 1 };

  test("the whole clip, or the trim, at speed 1 and one play", () => {
    expect(outputLength(plain, 8)).toBe(8);
    expect(outputLength({ ...plain, trim: { start: 2, end: 5 } }, 8)).toBe(3);
  });

  test("divides by the speed and multiplies by the plays", () => {
    expect(outputLength({ ...plain, speed: 2 }, 8)).toBe(4);
    expect(outputLength({ ...plain, speed: 0.5 }, 8)).toBe(16);
    expect(outputLength({ trim: { start: 2, end: 5 }, speed: 1.5, loop: 3 }, 8)).toBeCloseTo(6, 9);
  });

  test("keeps a trim that reaches past the clip inside it", () => {
    expect(outputLength({ ...plain, trim: { start: -1, end: 20 } }, 8)).toBe(8);
  });
});

describe("clipToOutputTime", () => {
  const plain = { trim: null, speed: 1, reverse: false };

  test("speed 1 and no trim: the clip's own time", () => {
    expect(clipToOutputTime(plain, 10, 0)).toBe(0);
    expect(clipToOutputTime(plain, 10, 4.5)).toBe(4.5);
  });

  test("a trim starts the result at its start", () => {
    expect(clipToOutputTime({ ...plain, trim: { start: 2, end: 8 } }, 10, 2)).toBe(0);
    expect(clipToOutputTime({ ...plain, trim: { start: 2, end: 8 } }, 10, 5)).toBe(3);
  });

  test("speed 2 halves the time from the trim start", () => {
    expect(clipToOutputTime({ ...plain, speed: 2 }, 10, 6)).toBe(3);
    expect(clipToOutputTime({ ...plain, speed: 2, trim: { start: 2, end: 8 } }, 10, 6)).toBe(2);
    expect(clipToOutputTime({ ...plain, speed: 0.5, trim: { start: 2, end: 8 } }, 10, 3)).toBe(2);
  });

  test("reverse plays the trim's end first", () => {
    const rev = { ...plain, reverse: true, trim: { start: 2, end: 8 } };
    expect(clipToOutputTime(rev, 10, 8)).toBe(0);
    expect(clipToOutputTime(rev, 10, 2)).toBe(6);
    expect(clipToOutputTime(rev, 10, 7)).toBe(1);
    expect(clipToOutputTime({ ...rev, speed: 2 }, 10, 4)).toBe(2);
  });

  test("a time outside the trim counts as its nearest end", () => {
    const trimmed = { ...plain, trim: { start: 2, end: 8 } };
    expect(clipToOutputTime(trimmed, 10, 0)).toBe(0);
    expect(clipToOutputTime(trimmed, 10, 9)).toBe(6);
  });
});
