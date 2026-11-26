import { describe, expect, test } from "vitest";
import { renderOverlayFrame } from "@/lib/video/overlay";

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
});
