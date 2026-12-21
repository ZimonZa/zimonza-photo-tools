import { describe, expect, test } from "vitest";
import { ExportCanceledError } from "@/lib/video/errors";
import { grabFrame } from "@/lib/video/outputs/frame";
import { BASE_RECIPE, type EditRecipe } from "@/lib/video/recipe";
import { isBlue, isGreen, isRed, type Rgb } from "@/lib/video/test-utils/colors";
import { makeTestClip } from "@/lib/video/test-utils/make-clip";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Most recipes here resize their output (320 × 180 clips → 256 × 144). An export at the source's own
 * size makes Mediabunny test-encode a frame first, and that test encode sometimes never finishes on
 * this PC while other test runs share the GPU's encoder; resizing skips it. `framePlan` now steers the
 * window off that path at full size too (the "own size" tests). See the stream O report.
 */
const SMALLER = { frame: { kind: "source", maxLongSide: 256 } } as const;

const recipeOf = (file: File, partial: Partial<EditRecipe> = {}): EditRecipe => ({ ...BASE_RECIPE, ...SMALLER, file, ...partial });

/** The colour at one point of a photo, decoded by the browser (default: the centre). */
async function colourAt(photo: Blob, x?: number, y?: number): Promise<Rgb> {
  const bitmap = await createImageBitmap(photo);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No 2D context");
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(x ?? Math.floor(bitmap.width / 2), y ?? Math.floor(bitmap.height / 2), 1, 1);
    return [data[0], data[1], data[2]];
  } finally {
    bitmap.close();
  }
}

/** 2 s, red for the first second and blue for the second. */
const redThenBlue = (o: { width?: number; height?: number } = {}) =>
  makeTestClip({ seconds: 2, width: o.width ?? 320, height: o.height ?? 180, audio: false, pattern: "halves" });

describe("grabFrame", () => {
  test("the frame at 0.2 s is red and at 1.8 s blue, at the output size, as JPEG", async () => {
    const recipe = recipeOf(await redThenBlue());
    const early = await grabFrame(recipe, 0.2, "jpeg");
    const late = await grabFrame(recipe, 1.8, "jpeg");

    expect(early).toMatchObject({ width: 256, height: 144, fileName: "clip-zimonza-frame.jpg" });
    expect(early.blob.type).toBe("image/jpeg");
    expect(Array.from(new Uint8Array(await early.blob.arrayBuffer()).subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
    const bitmap = await createImageBitmap(early.blob);
    expect([bitmap.width, bitmap.height]).toEqual([256, 144]);
    bitmap.close();
    const red = await colourAt(early.blob);
    const blue = await colourAt(late.blob);
    expect(isRed(red), `0.2 s: ${red}`).toBe(true);
    expect(isBlue(blue), `1.8 s: ${blue}`).toBe(true);
  });

  test("a quarter turn swaps width and height", async () => {
    const frame = await grabFrame(recipeOf(await redThenBlue(), { rotate: 90 }), 0.5, "jpeg");
    expect(frame).toMatchObject({ width: 144, height: 256 });
    const bitmap = await createImageBitmap(frame.blob);
    expect([bitmap.width, bitmap.height]).toEqual([144, 256]);
    bitmap.close();
  });

  test("PNG output starts with the PNG signature", async () => {
    const frame = await grabFrame(recipeOf(await redThenBlue()), 0.2, "png");
    expect(frame.blob.type).toBe("image/png");
    expect(frame.fileName).toBe("clip-zimonza-frame.png");
    expect(Array.from(new Uint8Array(await frame.blob.arrayBuffer()).subarray(0, 8))).toEqual(PNG_SIGNATURE);
    expect(isRed(await colourAt(frame.blob))).toBe(true);
  });

  test("speed and reverse show the moment the export plays then", async () => {
    const file = await redThenBlue();
    const colour = async (partial: Partial<EditRecipe>, at: number) => colourAt((await grabFrame(recipeOf(file, partial), at, "jpeg")).blob);
    // At 2× the 2 s clip lasts 1 s: 0.8 s shows 1.6 s of the clip.
    expect(isRed(await colour({ speed: 2 }, 0.2))).toBe(true);
    expect(isBlue(await colour({ speed: 2 }, 0.8))).toBe(true);
    // Reversed, blue comes first.
    expect(isBlue(await colour({ reverse: true }, 0.2))).toBe(true);
    expect(isRed(await colour({ reverse: true }, 1.8))).toBe(true);
  });

  test("a fade-in halfway through darkens the frame to half", async () => {
    const frame = await grabFrame(recipeOf(await redThenBlue(), { fadeInSec: 1 }), 0.5, "png");
    const [r, g, b] = await colourAt(frame.blob);
    expect(r).toBeGreaterThan(95);
    expect(r).toBeLessThan(160);
    expect(g).toBeLessThan(60);
    expect(b).toBeLessThan(60);
  });

  test("the watermark is drawn over the picture", async () => {
    const swatch = new OffscreenCanvas(40, 40);
    const ctx = swatch.getContext("2d");
    if (!ctx) throw new Error("No 2D context");
    ctx.fillStyle = "#0f0";
    ctx.fillRect(0, 0, 40, 40);
    const image = await swatch.convertToBlob({ type: "image/png" });
    const watermark = { image, widthPct: 40, opacity: 1, position: { anchor: "center" } } as const;
    const frame = await grabFrame(recipeOf(await redThenBlue(), { watermark }), 0.2, "png");
    expect(isGreen(await colourAt(frame.blob))).toBe(true);
    // Outside the watermark the picture shows.
    expect(isRed(await colourAt(frame.blob, 10, 10))).toBe(true);
  });

  test("a merged clip of another shape shows at clip 1's size", async () => {
    const red = await makeTestClip({ seconds: 1, width: 320, height: 180, audio: false, pattern: "solid-red" });
    const tall = await redThenBlue({ width: 180, height: 320 });
    // The crop keeps the blurred fit off Mediabunny's same-size test encode (see SMALLER).
    const crop = { left: 0, top: 0, width: 180, height: 300 };
    const recipe = recipeOf(red, { moreClips: [{ file: tall, trim: null, crop }] });
    const inFirst = await grabFrame(recipe, 0.5, "jpeg");
    const inSecond = await grabFrame(recipe, 2.5, "jpeg");
    expect(inSecond).toMatchObject({ width: 256, height: 144 });
    expect(isRed(await colourAt(inFirst.blob))).toBe(true);
    expect(isBlue(await colourAt(inSecond.blob))).toBe(true);
  });

  test("at the video's own size (the default) the photo is full size, edge to edge", async () => {
    const recipe: EditRecipe = { ...BASE_RECIPE, file: await redThenBlue() };
    const early = await grabFrame(recipe, 0.2, "png");
    const late = await grabFrame(recipe, 1.8, "png");
    expect(early).toMatchObject({ width: 320, height: 180 });
    const bitmap = await createImageBitmap(early.blob);
    expect([bitmap.width, bitmap.height]).toEqual([320, 180]);
    bitmap.close();
    expect(isRed(await colourAt(early.blob))).toBe(true);
    // The 2 px the window drops are stretched back: no dark edge.
    expect(isRed(await colourAt(early.blob, 319, 90))).toBe(true);
    expect(isBlue(await colourAt(late.blob))).toBe(true);
  });

  test("at the default size, a merged clip of another shape with no crop shows at clip 1's size", async () => {
    const red = await makeTestClip({ seconds: 1, width: 320, height: 180, audio: false, pattern: "solid-red" });
    const tall = await redThenBlue({ width: 180, height: 320 });
    const recipe: EditRecipe = { ...BASE_RECIPE, file: red, moreClips: [{ file: tall, trim: null, crop: null }] };
    const inSecond = await grabFrame(recipe, 2.5, "jpeg");
    expect(inSecond).toMatchObject({ width: 320, height: 180 });
    expect(isBlue(await colourAt(inSecond.blob))).toBe(true);
  });

  test("aborting during the window's export rejects with ExportCanceledError", async () => {
    const controller = new AbortController();
    const run = grabFrame(recipeOf(await redThenBlue()), 0.2, "jpeg", {
      signal: controller.signal,
      onStatus: (s) => {
        if (s.phase === "encoding") controller.abort();
      },
    });
    await expect(run).rejects.toBeInstanceOf(ExportCanceledError);
  });

  test("an aborted signal rejects at once", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(grabFrame(recipeOf(await redThenBlue()), 0.2, "jpeg", { signal: controller.signal })).rejects.toBeInstanceOf(
      ExportCanceledError
    );
  });

  test("progress rises to 1", async () => {
    const seen: number[] = [];
    await grabFrame(recipeOf(await redThenBlue()), 0.2, "jpeg", { onProgress: (p) => seen.push(p) });
    expect(seen.at(-1)).toBe(1);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
  });
});
