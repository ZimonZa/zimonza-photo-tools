import { describe, expect, test } from "vitest";
import type { VideoInfo } from "@/lib/video/engines/types";
import type { ExportOptions, ExportResult } from "@/lib/video/export";
import { framePlan, grabFrame, type FrameDeps } from "@/lib/video/outputs/frame";
import { BASE_RECIPE, type EditRecipe, type ImageOverlay, type TextOverlay } from "@/lib/video/recipe";

const info = (durationSec: number, width = 1920, height = 1080): VideoInfo => ({
  durationSec,
  startSec: 0,
  width,
  height,
  rotation: 0,
  videoCodec: "avc",
  audioCodec: "aac",
  hasAudio: true,
  readableByMediabunny: true,
});

const first = new File([new Uint8Array(1)], "Trip.MOV");
const second = new File([new Uint8Array(1)], "b.mp4");
const recipe = (partial: Partial<EditRecipe> = {}): EditRecipe => ({ ...BASE_RECIPE, file: first, ...partial });

/** What a frame window's recipe holds besides the clip, its trim, crop and frame. */
const WINDOW_BASE = { ...BASE_RECIPE, muted: true, size: { kind: "quality", level: "high" }, container: "mp4" } as const;

describe("framePlan", () => {
  test("a plain recipe: half a second of the clip from that time, the frame first", () => {
    const r = recipe({ rotate: 90, flipH: true, crop: { left: 0, top: 0, width: 800, height: 800 }, frame: { kind: "percent", percent: 50 } });
    expect(framePlan(r, [info(10)], 2)).toEqual({
      recipe: { ...WINDOW_BASE, file: first, trim: { start: 2, end: 2.5 }, crop: r.crop, rotate: 90, flipH: true, flipV: false, frame: r.frame },
      offsetSec: 0,
      gain: 1,
    });
  });

  test("a trim moves the window into the clip", () => {
    expect(framePlan(recipe({ trim: { start: 1, end: 5 } }), [info(10)], 2).recipe.trim).toEqual({ start: 3, end: 3.5 });
  });

  test("near the clip's end the window ends there and the frame sits inside it", () => {
    const plan = framePlan(recipe(), [info(10)], 9.9);
    expect(plan.recipe.trim).toEqual({ start: 9.5, end: 10 });
    expect(plan.offsetSec).toBeCloseTo(0.4, 9);
  });

  test("a clip shorter than the window is used whole", () => {
    const plan = framePlan(recipe(), [info(0.3)], 0.1);
    expect(plan.recipe.trim).toEqual({ start: 0, end: 0.3 });
    expect(plan.offsetSec).toBeCloseTo(0.1, 9);
  });

  test("the time is clamped into the output", () => {
    const plan = framePlan(recipe(), [info(10)], 100);
    expect(plan.recipe.trim).toEqual({ start: 9.5, end: 10 });
    expect(plan.offsetSec).toBeCloseTo(0.5 - 1 / 30, 9);
  });

  test("speed and reverse pick the clip time; the window itself plays plainly", () => {
    const fast = framePlan(recipe({ speed: 2 }), [info(10)], 1);
    expect(fast.recipe.trim).toEqual({ start: 2, end: 2.5 });
    expect(fast.recipe).toMatchObject({ speed: 1, reverse: false, loop: 1 });
    expect(framePlan(recipe({ reverse: true }), [info(4)], 1).recipe.trim).toEqual({ start: 3, end: 3.5 });
  });

  test("text, watermark, fades, volume and merges stay out of the window", () => {
    const text: TextOverlay = { text: "Hi", sizePct: 8, color: "#ffffff", box: false, position: { anchor: "bottom" } };
    const r = recipe({ text, volume: 2, fadeInSec: 1, moreClips: [{ file: second, trim: null, crop: null }] });
    const plan = framePlan(r, [info(5), info(5)], 2);
    expect(plan.recipe).toMatchObject({ text: null, watermark: null, volume: 1, fadeInSec: 0, fadeOutSec: 0, moreClips: [] });
  });

  test("fades: the gain at that output time", () => {
    expect(framePlan(recipe({ fadeInSec: 1 }), [info(10)], 0.5).gain).toBeCloseTo(0.5, 9);
    expect(framePlan(recipe({ fadeOutSec: 2 }), [info(10)], 9).gain).toBeCloseTo(0.5, 9);
    expect(framePlan(recipe({ fadeInSec: 1, fadeOutSec: 1 }), [info(10)], 5).gain).toBe(1);
  });

  test("a merged clip of another shape is fitted into clip 1's frame, blurred", () => {
    const crop = { left: 0, top: 200, width: 1080, height: 1080 };
    const r = recipe({ moreClips: [{ file: second, trim: { start: 1, end: 3 }, crop }] });
    const plan = framePlan(r, [info(2), info(3, 1080, 1920)], 2.5);
    expect(plan.recipe).toEqual({
      ...WINDOW_BASE,
      file: second,
      trim: { start: 1.5, end: 2 },
      crop,
      frame: { kind: "exact", width: 1920, height: 1080, fit: "blur" },
    });
    expect(plan.offsetSec).toBe(0);
  });

  test("with an exact frame a merged clip takes that frame's size and fit; clip 1 keeps the frame as set", () => {
    const frame = { kind: "exact", width: 1280, height: 720, fit: "cover" } as const;
    const r = recipe({ frame, moreClips: [{ file: second, trim: null, crop: null }] });
    const infos = [info(2), info(3, 1080, 1920)];
    expect(framePlan(r, infos, 2.5).recipe.frame).toEqual({ kind: "exact", width: 1280, height: 720, fit: "cover" });
    expect(framePlan(r, infos, 1).recipe.frame).toBe(frame);
  });
});

describe("grabFrame", () => {
  const video = new Blob([new Uint8Array(10)], { type: "video/mp4" });
  const result: ExportResult = {
    blob: video,
    fileName: "x.mp4",
    engine: "webcodecs",
    width: 1920,
    height: 1080,
    attempts: 1,
    steppedDown: false,
    elapsedMs: 1,
    info: info(10),
  };

  function fakes() {
    const probed: File[] = [];
    const exported: { recipe: EditRecipe; options: ExportOptions }[] = [];
    const rendered: Parameters<FrameDeps["renderFrame"]>[] = [];
    const deps: FrameDeps = {
      probe: async (f) => {
        probed.push(f);
        return f === second ? info(3) : info(10);
      },
      exportVideo: async (r, options) => {
        exported.push({ recipe: r, options });
        return result;
      },
      renderFrame: async (...args) => {
        rendered.push(args);
        return { blob: new Blob(["x"], { type: args[1].format === "png" ? "image/png" : "image/jpeg" }), width: 1920, height: 1080 };
      },
    };
    return { deps, probed, exported, rendered };
  }

  test("exports the window, then draws its frame with the overlay and the fade", async () => {
    const { deps, probed, exported, rendered } = fakes();
    const text: TextOverlay = { text: "Hi", sizePct: 8, color: "#ffffff", box: true, position: { anchor: "top" } };
    const watermark: ImageOverlay = { image: new Blob(["png"]), widthPct: 20, opacity: 0.8, position: { x: 0.5, y: 0.5 } };
    const r = recipe({ text, watermark, fadeInSec: 1, moreClips: [{ file: second, trim: null, crop: null }] });

    const frame = await grabFrame(r, 0.5, "jpeg", deps);

    expect(probed).toEqual([first, second]);
    const plan = framePlan(r, [info(10), info(3)], 0.5);
    expect(exported).toHaveLength(1);
    expect(exported[0].recipe).toEqual(plan.recipe);
    expect(rendered).toEqual([[video, { offsetSec: plan.offsetSec, gain: plan.gain, text, watermark, format: "jpeg" }]]);
    expect(frame).toMatchObject({ fileName: "Trip-zimonza-frame.jpg", width: 1920, height: 1080 });
    expect(frame.blob.type).toBe("image/jpeg");
  });

  test("PNG gets a .png name", async () => {
    const { deps } = fakes();
    const frame = await grabFrame(recipe(), 1, "png", deps);
    expect(frame.fileName).toBe("Trip-zimonza-frame.png");
  });
});
