import { describe, expect, test } from "vitest";
import type { VideoInfo } from "@/lib/video/engines/types";
import { InvalidEditError } from "@/lib/video/errors";
import { outputToClipTime } from "@/lib/video/outputs/time-map";
import { BASE_RECIPE, type EditRecipe } from "@/lib/video/recipe";

const info = (durationSec: number): VideoInfo => ({
  durationSec,
  startSec: 0,
  width: 1920,
  height: 1080,
  rotation: 0,
  videoCodec: "avc",
  audioCodec: "aac",
  hasAudio: true,
  readableByMediabunny: true,
});

const first = new File([new Uint8Array(1)], "a.mp4");
const second = new File([new Uint8Array(1)], "b.mp4");
const recipe = (partial: Partial<EditRecipe> = {}): EditRecipe => ({ ...BASE_RECIPE, file: first, ...partial });
const step = 1 / 30;

describe("outputToClipTime: one clip", () => {
  test("a plain clip shows its own time", () => {
    expect(outputToClipTime(recipe(), [info(10)], 1.25)).toEqual({ clip: 0, sec: 1.25, outSec: 1.25, totalSec: 10 });
  });

  test("a trim starts the output at the trim start", () => {
    expect(outputToClipTime(recipe({ trim: { start: 2, end: 6 } }), [info(10)], 1)).toEqual({
      clip: 0,
      sec: 3,
      outSec: 1,
      totalSec: 4,
    });
  });

  test("speed: 2× shows twice as far in, on the 30 fps grid", () => {
    const r = recipe({ speed: 2 });
    expect(outputToClipTime(r, [info(10)], 1)).toEqual({ clip: 0, sec: 2, outSec: 1, totalSec: 5 });
    // 1.01 s falls inside the grid frame that starts at 1 s.
    expect(outputToClipTime(r, [info(10)], 1.01)).toMatchObject({ sec: 2, outSec: 1 });
  });

  test("speed: 0.5× shows half as far in", () => {
    const at = outputToClipTime(recipe({ speed: 0.5 }), [info(10)], 3.05);
    expect(at.outSec).toBeCloseTo(91 / 30, 9);
    expect(at.sec).toBeCloseTo(91 / 60, 9);
    expect(at.totalSec).toBe(20);
  });

  test("loop: later plays start the clip again", () => {
    const r = recipe({ loop: 3 });
    expect(outputToClipTime(r, [info(4)], 9)).toEqual({ clip: 0, sec: 1, outSec: 9, totalSec: 12 });
    expect(outputToClipTime(r, [info(4)], 4)).toMatchObject({ sec: 0 });
  });

  test("reverse: plays from the end backwards", () => {
    const r = recipe({ reverse: true });
    expect(outputToClipTime(r, [info(4)], 1)).toEqual({ clip: 0, sec: 3, outSec: 1, totalSec: 4 });
    const start = outputToClipTime(r, [info(4)], 0);
    expect(start.sec).toBeLessThan(4);
    expect(start.sec).toBeCloseTo(4, 5);
  });

  test("reverse with a loop", () => {
    expect(outputToClipTime(recipe({ reverse: true, loop: 2 }), [info(4)], 5)).toMatchObject({ sec: 3, outSec: 5 });
  });
});

describe("outputToClipTime: two merged clips", () => {
  const two = (partial: Partial<EditRecipe> = {}) =>
    recipe({ moreClips: [{ file: second, trim: null, crop: null }], ...partial });

  test("the second clip follows the first", () => {
    const infos = [info(2), info(3)];
    expect(outputToClipTime(two(), infos, 1)).toEqual({ clip: 0, sec: 1, outSec: 1, totalSec: 5 });
    expect(outputToClipTime(two(), infos, 2.5)).toEqual({ clip: 1, sec: 0.5, outSec: 2.5, totalSec: 5 });
  });

  test("reverse plays the last clip first, each backwards", () => {
    const infos = [info(2), info(3)];
    expect(outputToClipTime(two({ reverse: true }), infos, 1)).toMatchObject({ clip: 1, sec: 2 });
    expect(outputToClipTime(two({ reverse: true }), infos, 3.5)).toMatchObject({ clip: 0, sec: 1.5 });
  });

  test("each clip's own trim, at 2×", () => {
    const r = two({
      speed: 2,
      trim: { start: 1, end: 3 },
      moreClips: [{ file: second, trim: { start: 0.5, end: 2.5 }, crop: null }],
    });
    expect(outputToClipTime(r, [info(10), info(10)], 1.5)).toEqual({ clip: 1, sec: 1.5, outSec: 1.5, totalSec: 2 });
  });
});

describe("outputToClipTime: cuts off the 30 fps grid", () => {
  const two = (partial: Partial<EditRecipe> = {}) =>
    recipe({ moreClips: [{ file: second, trim: null, crop: null }], ...partial });

  test("at 2×, the grid frame just before a cut still shows the first clip", () => {
    // 2.01 s + 3 s at 2×: clip 1 ends at 1.005 s; the composer paints clip 1 at source 2.0 s from 1.0 s.
    const at = outputToClipTime(two({ speed: 2 }), [info(2.01), info(3)], 1.01);
    expect(at.clip).toBe(0);
    expect(at.outSec).toBeCloseTo(1, 9);
    expect(at.sec).toBeCloseTo(2, 9);
  });

  test("reversed with a loop, the grid frame before the second play is still the first play's", () => {
    const at = outputToClipTime(recipe({ reverse: true, loop: 2 }), [info(4.01)], 4.02);
    expect(at.clip).toBe(0);
    expect(at.outSec).toBeCloseTo(4, 9);
    expect(at.sec).toBeCloseTo(0.01, 9);
  });

  test("a plain merge at 1× switches clips exactly at the cut", () => {
    const infos = [info(2.01), info(3)];
    expect(outputToClipTime(two(), infos, 2.005)).toEqual({ clip: 0, sec: 2.005, outSec: 2.005, totalSec: 5.01 });
    const after = outputToClipTime(two(), infos, 2.02);
    expect(after.clip).toBe(1);
    expect(after.sec).toBeCloseTo(0.01, 9);
  });

  test("at 2×, the end is the last grid frame painted", () => {
    // 10.02 s at 2× is 5.01 s long; its last frame starts at 5.0 s and shows source 10.0 s.
    for (const t of [5.005, 100, Number.POSITIVE_INFINITY]) {
      const at = outputToClipTime(recipe({ speed: 2 }), [info(10.02)], t);
      expect(at.outSec).toBeCloseTo(5, 9);
      expect(at.sec).toBeCloseTo(10, 9);
    }
  });
});

describe("outputToClipTime: clamping and checks", () => {
  test("a time before the start is the first frame", () => {
    expect(outputToClipTime(recipe(), [info(10)], -1)).toMatchObject({ clip: 0, sec: 0, outSec: 0 });
    expect(outputToClipTime(recipe(), [info(10)], Number.NaN)).toMatchObject({ sec: 0, outSec: 0 });
    expect(outputToClipTime(recipe(), [info(10)], Number.NEGATIVE_INFINITY)).toMatchObject({ sec: 0, outSec: 0 });
  });

  test("a time at or past the end is the last frame", () => {
    // Speed 1: the source's very last frame (a 60 fps source too); its fade is read one grid step back.
    for (const t of [10, 100, Number.POSITIVE_INFINITY]) {
      const at = outputToClipTime(recipe(), [info(10)], t);
      expect(at.outSec).toBeCloseTo(10 - step, 9);
      expect(at.sec).toBeLessThan(10);
      expect(at.sec).toBeCloseTo(10, 5);
    }
    // Re-timed: the last grid frame painted.
    const reversed = outputToClipTime(recipe({ reverse: true }), [info(4)], 4);
    expect(reversed.outSec).toBeCloseTo(4 - step, 9);
    expect(reversed.sec).toBeCloseTo(step, 9);
  });

  test("the size and split settings don't matter", () => {
    const r = recipe({ size: { kind: "target", bytes: 1000 }, splitSec: 5 });
    expect(outputToClipTime(r, [info(10)], 7)).toMatchObject({ clip: 0, sec: 7 });
  });

  test("an edit out of range throws like an export would", () => {
    expect(() => outputToClipTime(recipe({ speed: 10 }), [info(10)], 1)).toThrow(InvalidEditError);
  });
});
