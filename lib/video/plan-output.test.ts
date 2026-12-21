import { describe, expect, test } from "vitest";
import type { VideoInfo } from "@/lib/video/engines/types";
import { InvalidEditError, InvalidTrimError, ReverseTooLongError, TargetTooSmallError } from "@/lib/video/errors";
import { planOutput } from "@/lib/video/plan-output";
import { BASE_RECIPE, MB, type ClipEdit, type EditRecipe } from "@/lib/video/recipe";

const INFO: VideoInfo = {
  durationSec: 60,
  startSec: 0,
  width: 1920,
  height: 1080,
  rotation: 0,
  videoCodec: "avc",
  audioCodec: "aac",
  hasAudio: true,
  readableByMediabunny: true,
};

function r(partial: Partial<EditRecipe> = {}): EditRecipe {
  const file = new File([new Uint8Array(1)], "Trip.MOV");
  Object.defineProperty(file, "size", { value: 150_000_000 });
  return { ...BASE_RECIPE, file, ...partial };
}

describe("planOutput", () => {
  test("quality mode plans and estimates", () => {
    expect(planOutput(INFO, r({ size: { kind: "quality", level: "balanced" } }))).toMatchObject({
      plan: { width: 1920, height: 1080, videoBps: 3_732_480, audioBps: 128_000 },
      estimatedBytes: 28_953_600,
      durationSec: 60,
    });
  });
  test("trim is normalized and sets the duration", () => {
    expect(planOutput(INFO, r({ trim: { start: 10, end: 999 }, size: { kind: "target", bytes: 20 * MB } }))).toMatchObject({
      trim: { start: 10, end: 60 },
      durationSec: 50,
    });
  });
  test("target mode never estimates above the target", () => {
    expect(planOutput(INFO, r({ size: { kind: "target", bytes: 20 * MB } })).estimatedBytes).toBeLessThanOrEqual(20 * MB);
  });
  test("throws TargetTooSmallError for an impossible target", () => {
    expect(() => planOutput({ ...INFO, durationSec: 600 }, r({ size: { kind: "target", bytes: 2 * MB } }))).toThrow(
      TargetTooSmallError
    );
  });
});

const more = (bytes = 10_000_000): ClipEdit => {
  const file = new File([new Uint8Array(1)], "b.mp4");
  Object.defineProperty(file, "size", { value: bytes });
  return { file, trim: null, crop: null };
};
const infoOf = (partial: Partial<VideoInfo>): VideoInfo => ({ ...INFO, ...partial });

describe("planOutput timeline", () => {
  test("merge adds clip lengths after each trim", () => {
    const out = planOutput(
      infoOf({ durationSec: 10 }),
      r({ moreClips: [{ ...more(), trim: { start: 1, end: 7 } }] }),
      [infoOf({ durationSec: 10 })]
    );
    expect(out.durationSec).toBe(16);
    expect(out.clipTrims).toEqual([null, { start: 1, end: 7 }]);
  });
  test("speed and loop scale the output length", () => {
    expect(planOutput(infoOf({ durationSec: 12 }), r({ speed: 2, loop: 3 })).durationSec).toBe(18);
  });
  test("other-shaped clips get the blurred background unless the frame is exact", () => {
    const portrait = infoOf({ width: 1080, height: 1920 });
    const src = planOutput(INFO, r({ moreClips: [more()] }), [portrait]);
    expect(src.clipFrames[1].fit).toBe("blur");
    const exact = planOutput(
      INFO,
      r({ moreClips: [more()], frame: { kind: "exact", width: 1280, height: 720, fit: "cover" } }),
      [portrait]
    );
    expect(exact.clipFrames[1].fit).toBe("cover");
    expect(planOutput(INFO, r({ moreClips: [more()] }), [INFO]).clipFrames[1].fit).toBeNull();
    expect(src.clipFrames[0]).toEqual({ crop: src.crop, fit: src.fit });
  });
  test("split windows the output and plans each part against the target", () => {
    const out = planOutput(
      infoOf({ durationSec: 200 }),
      r({ splitSec: 90, size: { kind: "target", bytes: 16 * MB } })
    );
    expect(out.parts).toEqual([
      { start: 0, end: 90 },
      { start: 90, end: 180 },
      { start: 180, end: 200 },
    ]);
    expect(out.partSec).toBe(90);
    expect(out.estimatedPartBytes).toBeLessThanOrEqual(16_000_000);
    expect(out.estimatedBytes).toBeLessThanOrEqual(3 * 16_000_000);
  });
  test("no split gives one part covering everything", () => {
    const out = planOutput(INFO, r());
    expect(out.parts).toEqual([{ start: 0, end: 60 }]);
    expect(out.partSec).toBe(60);
  });
  test("rejects out-of-range edits with InvalidEditError", () => {
    const bad: Partial<EditRecipe>[] = [
      { speed: 5 },
      { speed: 0.1 },
      { loop: 11 },
      { loop: 1.5 },
      { volume: 4 },
      { fadeInSec: 0.2 },
      { fadeInSec: 4 },
      { fadeInSec: 3, fadeOutSec: 3, trim: { start: 0, end: 5 } },
      { splitSec: 2 },
      { moreClips: Array.from({ length: 10 }, () => more()) },
      { text: { text: "x".repeat(201), sizePct: 5, color: "#ffffff", box: false, position: { anchor: "center" } } },
    ];
    for (const b of bad) {
      const infos = (b.moreClips ?? []).map(() => INFO);
      expect(() => planOutput(INFO, r(b), infos)).toThrow(InvalidEditError);
    }
  });
  test("a mismatched moreInfos is a plain error", () => {
    expect(() => planOutput(INFO, r({ moreClips: [more()] }))).toThrow("Missing clip details.");
  });
  test("reverse longer than the limit throws ReverseTooLongError", () => {
    try {
      planOutput(infoOf({ durationSec: 200 }), r({ reverse: true }));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ReverseTooLongError);
      expect((e as ReverseTooLongError).maxSec).toBe(180);
    }
  });
  test("merge source bitrate is total bytes over total seconds; speed-up raises the ceiling", () => {
    const merged = planOutput(INFO, r(), []);
    expect(merged.sourceBps).toBe((150_000_000 * 8) / 60);
    const two = planOutput(INFO, r({ moreClips: [more(30_000_000)] }), [infoOf({ durationSec: 60 })]);
    expect(two.sourceBps).toBe(((150_000_000 + 30_000_000) * 8) / 120);
    expect(planOutput(INFO, r({ speed: 2 })).sourceBps).toBe(((150_000_000 * 8) / 60) * 2);
    expect(planOutput(INFO, r({ speed: 0.5 })).sourceBps).toBe((150_000_000 * 8) / 60);
  });
  test("limit values themselves are accepted", () => {
    const text = { text: "x".repeat(200), sizePct: 5, color: "#ffffff", box: false, position: { anchor: "center" as const } };
    const ok: Partial<EditRecipe>[] = [
      { loop: 10 },
      { fadeInSec: 0.5, fadeOutSec: 0.5 },
      { fadeInSec: 3, fadeOutSec: 3 },
      { speed: 0.25 },
      { speed: 4 },
      { text },
      { splitSec: 5 },
    ];
    for (const o of ok) expect(() => planOutput(INFO, r(o))).not.toThrow();
    expect(() => planOutput(infoOf({ durationSec: 180 }), r({ reverse: true }))).not.toThrow();
  });
  test("a bad trim on clip 2 wins over an out-of-range edit", () => {
    const bad = { ...more(), trim: { start: 50, end: 40 } };
    expect(() => planOutput(INFO, r({ speed: 9, moreClips: [bad] }), [INFO])).toThrow(InvalidTrimError);
  });
});
