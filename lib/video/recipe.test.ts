import { describe, expect, test } from "vitest";
import { InvalidTrimError } from "@/lib/video/errors";
import {
  BASE_RECIPE,
  clipsOf,
  isTimelineRecipe,
  normalizeTrim,
  outputFileName,
  withClips,
  type ClipEdit,
  type EditRecipe,
} from "@/lib/video/recipe";

const file = (name: string) => new File([new Uint8Array(1)], name);
const recipe = (): EditRecipe => ({ ...BASE_RECIPE, file: file("a.mp4") });
const clip = (name: string, trim: ClipEdit["trim"] = null): ClipEdit => ({ file: file(name), trim, crop: null });

describe("clipsOf / withClips", () => {
  test("clipsOf lists clip 1 then moreClips; withClips is its inverse", () => {
    const r: EditRecipe = {
      ...recipe(),
      trim: { start: 1, end: 5 },
      crop: { left: 0, top: 0, width: 10, height: 10 },
      moreClips: [clip("b.mp4", { start: 0, end: 2 }), clip("c.mp4")],
    };
    const clips = clipsOf(r);
    expect(clips.map((c) => c.file.name)).toEqual(["a.mp4", "b.mp4", "c.mp4"]);
    expect(clips[0]).toEqual({ file: r.file, trim: r.trim, crop: r.crop });
    expect(withClips(r, clips)).toEqual(r);
    const two = withClips(r, [clips[2], clips[0]]);
    expect(two.file.name).toBe("c.mp4");
    expect(two.moreClips.map((c) => c.file.name)).toEqual(["a.mp4"]);
    expect(() => withClips(r, [])).toThrow();
  });
});

describe("isTimelineRecipe", () => {
  test("is false for BASE_RECIPE and true for each new field", () => {
    const base = recipe();
    expect(isTimelineRecipe(base)).toBe(false);
    const changes: Partial<EditRecipe>[] = [
      { speed: 2 },
      { reverse: true },
      { loop: 2 },
      { volume: 1.5 },
      { fadeInSec: 1 },
      { fadeOutSec: 1 },
      { text: { text: "Hi", sizePct: 5, color: "#ffffff", box: false, position: { anchor: "bottom" } } },
      { watermark: { image: new Blob(["x"]), widthPct: 20, opacity: 1, position: { anchor: "top-right" } } },
      { moreClips: [clip("b.mp4")] },
    ];
    for (const c of changes) expect(isTimelineRecipe({ ...base, ...c })).toBe(true);
  });
  test("a split alone is still a plain recipe", () => {
    expect(isTimelineRecipe({ ...recipe(), splitSec: 90 })).toBe(false);
  });
});

describe("part file names", () => {
  test("numbered and plain", () => {
    expect(outputFileName("Trip.MOV", "mp4", 2)).toBe("Trip-zimonza-part2.mp4");
    expect(outputFileName("Trip.MOV", "mp4")).toBe("Trip-zimonza.mp4");
  });
});


describe("normalizeTrim", () => {
  test("accepts a 0.1 s trim despite floating-point noise", () => {
    expect(normalizeTrim({ start: 0.2, end: 0.3 }, 30)).toEqual({ start: 0.2, end: 0.3 });
  });

  test("no trim stays no trim", () => {
    expect(normalizeTrim(null, 30)).toBeNull();
  });

  test("a range covering the whole clip means no trim", () => {
    expect(normalizeTrim({ start: 0, end: 30 }, 30)).toBeNull();
    expect(normalizeTrim({ start: 0, end: 45 }, 30)).toBeNull();
  });

  test("clamps the end to the clip duration", () => {
    expect(normalizeTrim({ start: 5, end: 99 }, 30)).toEqual({ start: 5, end: 30 });
  });

  test("clamps a negative start to zero", () => {
    expect(normalizeTrim({ start: -2, end: 10 }, 30)).toEqual({ start: 0, end: 10 });
  });

  test("rejects ranges shorter than 0.1 s", () => {
    expect(() => normalizeTrim({ start: 10, end: 10.05 }, 30)).toThrow(InvalidTrimError);
  });

  test("rejects an end before the start", () => {
    expect(() => normalizeTrim({ start: 12, end: 8 }, 30)).toThrow(InvalidTrimError);
  });

  test("rejects a start past the end of the clip", () => {
    expect(() => normalizeTrim({ start: 40, end: 50 }, 30)).toThrow(InvalidTrimError);
  });
});

describe("outputFileName", () => {
  test("replaces only the last extension and adds the suffix", () => {
    expect(outputFileName("My clip.final.MOV", "mp4")).toBe("My clip.final-zimonza.mp4");
  });

  test("handles names without an extension", () => {
    expect(outputFileName("noext", "mp4")).toBe("noext-zimonza.mp4");
  });

  test("uses the container as the extension", () => {
    expect(outputFileName("Trip.MOV", "webm")).toBe("Trip-zimonza.webm");
  });

  test("falls back to 'video' for an empty name", () => {
    expect(outputFileName("", "mp4")).toBe("video-zimonza.mp4");
  });
});
