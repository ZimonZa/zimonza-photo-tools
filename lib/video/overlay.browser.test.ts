import { describe, expect, test } from "vitest";
import { InvalidEditError } from "@/lib/video/errors";
import { renderOverlayFrame } from "@/lib/video/overlay";
import type { TextOverlay } from "@/lib/video/recipe";

const frame = { width: 360, height: 640 };

async function redPng(): Promise<Blob> {
  const c = new OffscreenCanvas(20, 10);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#ff0000";
  ctx.fillRect(0, 0, 20, 10);
  return c.convertToBlob({ type: "image/png" });
}

function px(c: OffscreenCanvas, x: number, y: number) {
  return Array.from(c.getContext("2d")!.getImageData(x, y, 1, 1).data);
}

describe("renderOverlayFrame", () => {
  test("text with a box paints the box behind the text", async () => {
    const c = await renderOverlayFrame(
      { text: "Hi", sizePct: 10, color: "#ffffff", box: true, position: { anchor: "bottom" } },
      null,
      frame,
    );
    expect(c).not.toBeNull();
    expect(c!.width).toBe(360);
    expect(c!.height).toBe(640);
    const fontPx = 36;
    const pad = fontPx * 0.35;
    // Box sits on the bottom anchor; probe just inside its bottom-left corner via the box centre column.
    const boxH = fontPx * 1.2 + pad * 2;
    const y = Math.round(640 - 0.04 * 360 - boxH + 2);
    // Find the box's left edge: scan the row for the first non-transparent pixel.
    let left = -1;
    for (let x = 0; x < 360; x++) if (px(c!, x, y)[3] > 0) { left = x; break; }
    expect(left).toBeGreaterThan(0);
    const [r, g, b, a] = px(c!, left + 2, y);
    expect(r).toBeLessThan(40);
    expect(g).toBeLessThan(40);
    expect(b).toBeLessThan(40);
    expect(a).toBeGreaterThan(110);
    expect(a).toBeLessThan(170);
    expect(px(c!, 2, 2)[3]).toBe(0);
  });

  test("watermark is drawn at its opacity and size", async () => {
    const c = await renderOverlayFrame(
      null,
      { image: await redPng(), widthPct: 20, opacity: 0.5, position: { anchor: "top-left" } },
      frame,
    );
    // 72 wide, 36 tall, at the margin (14.4).
    const [r, , , a] = px(c!, 14 + 36, 14 + 18);
    expect(r).toBeGreaterThan(200);
    expect(Math.abs(a - 128)).toBeLessThanOrEqual(10);
    expect(px(c!, 2, 2)[3]).toBe(0);
    expect(px(c!, 14 + 72 + 10, 14 + 18)[3]).toBe(0);
    expect(px(c!, 14 + 36, 14 + 36 + 10)[3]).toBe(0);
  });

  test("nothing to draw returns null", async () => {
    expect(await renderOverlayFrame(null, null, frame)).toBeNull();
  });

  const textOf = (over: Partial<TextOverlay>): TextOverlay => ({
    text: "Hi",
    sizePct: 10,
    color: "#ffffff",
    box: true,
    position: { anchor: "center" },
    ...over,
  });

  /** Bounding box of the pixels satisfying `pred`. */
  function bbox(c: OffscreenCanvas, pred: (p: number[]) => boolean) {
    const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        if (pred([data[i], data[i + 1], data[i + 2], data[i + 3]])) {
          x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        }
      }
    return { x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }
  const isBox = (p: number[]) => p[3] > 0;
  const isGlyph = (p: number[]) => p[0] > 200 && p[1] > 200 && p[2] > 200 && p[3] > 200;

  test("text with surrounding spaces is centred in its box", async () => {
    const c = (await renderOverlayFrame(textOf({ text: "     Hi" }), null, frame))!;
    const box = bbox(c, isBox);
    const glyphs = bbox(c, isGlyph);
    expect(Math.abs((glyphs.x0 + glyphs.x1) / 2 - (box.x0 + box.x1) / 2)).toBeLessThanOrEqual(2);
  });

  test("the glyphs are painted in the text colour", async () => {
    const c = (await renderOverlayFrame(textOf({ color: "#00ff00" }), null, frame))!;
    const g = bbox(c, (p) => p[1] > 200 && p[0] < 60 && p[2] < 60 && p[3] > 200);
    expect(g.x1).toBeGreaterThan(0);
  });

  test("landscape and portrait frames with the same short side give the same text size", async () => {
    const a = (await renderOverlayFrame(textOf({}), null, { width: 360, height: 640 }))!;
    const b = (await renderOverlayFrame(textOf({}), null, { width: 640, height: 360 }))!;
    const ba = bbox(a, isBox);
    const bb = bbox(b, isBox);
    expect(bb.w).toBe(ba.w);
    expect(bb.h).toBe(ba.h);
  });

  test("an empty middle line still takes a line height", async () => {
    const c = (await renderOverlayFrame(textOf({ text: "A\n\nB" }), null, frame))!;
    const box = bbox(c, isBox);
    const px = 36;
    expect(Math.abs(box.h - (3 * px * 1.2 + 2 * px * 0.35))).toBeLessThanOrEqual(2);
  });

  test("text that is empty after trimming draws nothing", async () => {
    expect(await renderOverlayFrame(textOf({ text: "  \n " }), null, frame)).toBeNull();
    // Next to a watermark, the frame is exactly the watermark's own frame: no box, no glyphs. (Pixel
    // equality rather than the watermark's width, whose edges at x = 14.4 and 86.4 anti-alias
    // differently from one canvas to another.)
    const watermark = { image: await redPng(), widthPct: 20, opacity: 1, position: { anchor: "top-left" as const } };
    const withText = (await renderOverlayFrame(textOf({ text: " " }), watermark, frame))!;
    const alone = (await renderOverlayFrame(null, watermark, frame))!;
    const pixels = (c: OffscreenCanvas) => c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    expect(bbox(alone, isBox).w).toBeGreaterThan(0);
    expect(pixels(withText)).toEqual(pixels(alone));
  });

  test("text is drawn on top of a watermark at the same anchor", async () => {
    const c = (await renderOverlayFrame(
      textOf({ text: "HHHH", box: false, position: { anchor: "top-left" } }),
      { image: await redPng(), widthPct: 20, opacity: 1, position: { anchor: "top-left" } },
      frame,
    ))!;
    const white = bbox(c, isGlyph);
    expect(white.x1).toBeGreaterThan(0);
    expect(white.x0).toBeGreaterThanOrEqual(14);
    expect(white.x0).toBeLessThan(14 + 72);
  });

  test("an unreadable watermark rejects with a plain edit error", async () => {
    const junk = new Blob([crypto.getRandomValues(new Uint8Array(64))]);
    const err = await renderOverlayFrame(null, { image: junk, widthPct: 20, opacity: 1, position: { anchor: "top" } }, frame).catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(InvalidEditError);
    expect(err.message).toBe("The watermark image can't be read. Use a PNG or JPG file.");
  });
});
