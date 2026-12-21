import { describe, expect, test } from "vitest";
import type { VideoInfo } from "@/lib/video/engines/types";
import { containSize, previewCanvasSize, previewClipFrame, previewFadeGain, previewFrame } from "@/lib/video/preview-render";
import { BASE_RECIPE, type EditRecipe } from "@/lib/video/recipe";

describe("containSize", () => {
  test("the largest box of the shape that fits, in whole pixels", () => {
    expect(containSize({ width: 366, height: 300 }, { width: 1280, height: 720 })).toEqual({ width: 366, height: 205 });
    expect(containSize({ width: 366, height: 300 }, { width: 720, height: 1280 })).toEqual({ width: 168, height: 300 });
    expect(containSize({ width: 200, height: 200 }, { width: 1080, height: 1080 })).toEqual({ width: 200, height: 200 });
  });
  test("null while there is no room or no shape", () => {
    expect(containSize({ width: 0, height: 300 }, { width: 16, height: 9 })).toBeNull();
    expect(containSize({ width: 300, height: 300 }, { width: 0, height: 9 })).toBeNull();
  });
});

const INFO: VideoInfo = {
  durationSec: 10,
  startSec: 0,
  width: 1280,
  height: 720,
  rotation: 0,
  videoCodec: "avc",
  audioCodec: "aac",
  hasAudio: true,
  readableByMediabunny: true,
};

function r(partial: Partial<EditRecipe> = {}): EditRecipe {
  const file = new File([new Uint8Array(1)], "clip.mp4");
  Object.defineProperty(file, "size", { value: 5_000_000 });
  return { ...BASE_RECIPE, file, ...partial };
}

describe("previewCanvasSize", () => {
  test("scales the long side down to 960", () => {
    expect(previewCanvasSize({ width: 1920, height: 1080 })).toEqual({ width: 960, height: 540 });
    expect(previewCanvasSize({ width: 1080, height: 1920 })).toEqual({ width: 540, height: 960 });
  });
  test("never scales up", () => {
    expect(previewCanvasSize({ width: 640, height: 360 })).toEqual({ width: 640, height: 360 });
  });
  test("keeps both sides even", () => {
    expect(previewCanvasSize({ width: 1366, height: 768 })).toEqual({ width: 960, height: 538 });
  });
  test("takes another long-side limit", () => {
    expect(previewCanvasSize({ width: 1280, height: 720 }, 480)).toEqual({ width: 480, height: 270 });
  });
});

describe("previewFrame", () => {
  test("uses the export's plan size, crop and fit", () => {
    expect(previewFrame(INFO, r())).toEqual({
      out: { width: 1280, height: 720 },
      edits: { rotate: 0, flipH: false, flipV: false, crop: null, fit: null },
      trim: null,
    });
    expect(previewFrame(INFO, r({ rotate: 90 })).out).toEqual({ width: 720, height: 1280 });
    expect(previewFrame(INFO, r({ frame: { kind: "exact", width: 1080, height: 1920, fit: "blur" } }))).toMatchObject({
      out: { width: 1080, height: 1920 },
      edits: { fit: "blur" },
    });
  });

  test("passes the clamped crop and the normalized trim", () => {
    const f = previewFrame(INFO, r({ crop: { left: 1, top: 0, width: 5000, height: 361 }, trim: { start: 2, end: 99 } }));
    expect(f.edits.crop).toEqual({ left: 0, top: 0, width: 1280, height: 360 });
    expect(f.trim).toEqual({ start: 2, end: 10 });
  });

  test("still previews the picture when the target is too small to export", () => {
    const f = previewFrame(INFO, r({ size: { kind: "target", bytes: 1000 }, rotate: 90 }));
    expect(f.out).toEqual({ width: 720, height: 1280 });
  });

  test("an invalid output size falls back to the picture's own size", () => {
    const f = previewFrame(INFO, r({ frame: { kind: "exact", width: 0, height: 100, fit: "cover" } }));
    expect(f).toMatchObject({ out: { width: 1280, height: 720 }, edits: { fit: null } });
  });

  test("a trim that is too short plays the whole clip", () => {
    const f = previewFrame(INFO, r({ trim: { start: 5, end: 5.01 } }));
    expect(f.trim).toBeNull();
    expect(f.out).toEqual({ width: 1280, height: 720 });
  });
});

describe("previewFadeGain", () => {
  const timing = { trim: null, speed: 1, reverse: false, loop: 1, fadeInSec: 0, fadeOutSec: 0 };

  test("no fades: full brightness everywhere", () => {
    expect(previewFadeGain(timing, 10, 0)).toBe(1);
    expect(previewFadeGain(timing, 10, 10)).toBe(1);
  });

  test("fade in and out follow the result's time", () => {
    const f = { ...timing, fadeInSec: 1, fadeOutSec: 2 };
    expect(previewFadeGain(f, 10, 0)).toBe(0);
    expect(previewFadeGain(f, 10, 0.5)).toBe(0.5);
    expect(previewFadeGain(f, 10, 5)).toBe(1);
    expect(previewFadeGain(f, 10, 9)).toBe(0.5);
  });

  test("speed and trim move the fades with the result", () => {
    // Trim 2..8 at 2×: a 3 s result; clip time 3 plays at 0.5 s.
    expect(previewFadeGain({ ...timing, speed: 2, trim: { start: 2, end: 8 }, fadeInSec: 1 }, 10, 3)).toBe(0.5);
    // 7 plays at 2.5 s, half a second before the end.
    expect(previewFadeGain({ ...timing, speed: 2, trim: { start: 2, end: 8 }, fadeOutSec: 1 }, 10, 7)).toBe(0.5);
  });

  test("reverse puts the fade in at the clip's end", () => {
    const rev = { ...timing, reverse: true, fadeInSec: 1 };
    expect(previewFadeGain(rev, 10, 10)).toBe(0);
    expect(previewFadeGain(rev, 10, 0)).toBe(1);
  });

  test("with loops, the fade out waits for the last play", () => {
    // Shows the first play of three: the fade out at the end of the 30 s result never reaches it.
    expect(previewFadeGain({ ...timing, loop: 3, fadeOutSec: 1 }, 10, 9.9)).toBe(1);
  });
});

describe("previewClipFrame (a merge)", () => {
  const PORTRAIT: VideoInfo = { ...INFO, width: 720, height: 1280, durationSec: 6 };
  const more = (trim: { start: number; end: number } | null = null, crop: EditRecipe["crop"] = null) => ({
    file: new File([new Uint8Array(1)], "b.mp4"),
    trim,
    crop,
  });

  test("clip 1 previews exactly as on its own", () => {
    expect(previewClipFrame(r(), [INFO], 0)).toEqual(previewFrame(INFO, r()));
    expect(previewClipFrame(r({ trim: { start: 1, end: 4 } }), [INFO, PORTRAIT], 0)).toMatchObject({
      out: { width: 1280, height: 720 },
      edits: { crop: null, fit: null },
      trim: { start: 1, end: 4 },
    });
  });

  test("a later clip plays in the whole video's frame, with its own trim, clamped crop and fit", () => {
    const recipe = r({ moreClips: [more({ start: 2, end: 99 }, { left: 1, top: 0, width: 5000, height: 641 })] });
    expect(previewClipFrame(recipe, [INFO, PORTRAIT], 1)).toEqual({
      out: { width: 1280, height: 720 },
      edits: { rotate: 0, flipH: false, flipV: false, crop: { left: 0, top: 0, width: 720, height: 640 }, fit: "blur" },
      trim: { start: 2, end: 6 },
    });
    // An exact frame's own fit applies to a clip of another shape.
    const exact = r({ moreClips: [more()], frame: { kind: "exact", width: 1280, height: 720, fit: "cover" } });
    expect(previewClipFrame(exact, [INFO, PORTRAIT], 1).edits.fit).toBe("cover");
  });

  test("while another clip is still being read, or the merge can't be planned, the clip previews on its own", () => {
    const recipe = r({ moreClips: [more({ start: 1, end: 3 })] });
    expect(previewClipFrame(recipe, [null, PORTRAIT], 1)).toMatchObject({
      out: { width: 720, height: 1280 },
      edits: { fit: null },
      trim: { start: 1, end: 3 },
    });
    const tooSmall = { ...recipe, size: { kind: "target" as const, bytes: 1000 } };
    expect(previewClipFrame(tooSmall, [INFO, PORTRAIT], 1).out).toEqual({ width: 720, height: 1280 });
  });

  test("needs the clip's own details", () => {
    expect(() => previewClipFrame(r({ moreClips: [more()] }), [INFO, null], 1)).toThrow();
  });
});

describe("previewFadeGain in a merge", () => {
  const timing = { trim: null, speed: 1, reverse: false, loop: 1, fadeInSec: 1, fadeOutSec: 1 };

  test("a clip placed after others misses the fade in; the last one fades out at the whole result's end", () => {
    // Clip 2 of two 10 s clips: it starts at 10 s of a 20 s result.
    const second = { offsetSec: 10, totalSec: 20 };
    expect(previewFadeGain(timing, 10, 0, second)).toBe(1);
    expect(previewFadeGain(timing, 10, 9.5, second)).toBe(0.5);
    // Clip 1 fades in, and never reaches the fade out at 20 s.
    const first = { offsetSec: 0, totalSec: 20 };
    expect(previewFadeGain(timing, 10, 0.5, first)).toBe(0.5);
    expect(previewFadeGain(timing, 10, 9.9, first)).toBe(1);
  });
});
