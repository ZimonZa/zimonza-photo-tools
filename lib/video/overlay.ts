import { InvalidEditError } from "@/lib/video/errors";
import type { Size } from "@/lib/video/geometry";
import type { ImageOverlay, OverlayPosition, TextOverlay } from "@/lib/video/recipe";

/** Anchor margin, as % of the frame's short side. */
export const OVERLAY_MARGIN_PCT = 4;

/** Widest line may use this share of the frame width. */
const MAX_TEXT_WIDTH = 0.92;
/** Line height and box padding, in em. */
const LINE_HEIGHT_EM = 1.2;
const PADDING_EM = 0.35;
const BOX_COLOR = "rgba(0,0,0,0.55)";

export const TEXT_FONT = (px: number) => `600 ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);

/** Top-left corner for a box of the given size, kept inside the frame. */
export function placeBox(position: OverlayPosition, frame: Size, box: Size): { x: number; y: number } {
  const maxX = Math.max(0, frame.width - box.width);
  const maxY = Math.max(0, frame.height - box.height);
  if ("anchor" in position) {
    const m = (Math.min(frame.width, frame.height) * OVERLAY_MARGIN_PCT) / 100;
    const a = position.anchor;
    const x = a.endsWith("left") ? m : a.endsWith("right") ? maxX - m : maxX / 2;
    const y = a.startsWith("top") ? m : a.startsWith("bottom") ? maxY - m : maxY / 2;
    return { x: clamp(x, 0, maxX), y: clamp(y, 0, maxY) };
  }
  return {
    x: clamp(position.x * frame.width - box.width / 2, 0, maxX),
    y: clamp(position.y * frame.height - box.height / 2, 0, maxY),
  };
}

/** Font px from `sizePct`, shrunk until the widest line fits 92 % of the frame width. Only the width is fitted: many lines can still exceed the frame height. `measure` gives that width at a font size. */
export function textFontPx(text: TextOverlay, frame: Size, measure: (fontPx: number) => number): number {
  const start = Math.max(1, Math.round((Math.min(frame.width, frame.height) * text.sizePct) / 100));
  const limit = MAX_TEXT_WIDTH * frame.width;
  const width = measure(start);
  if (width <= limit) return start;
  let px = Math.max(1, Math.floor((start * limit) / width));
  while (px > 1 && measure(px) > limit) px--;
  return px;
}

function drawWatermark(ctx: OffscreenCanvasRenderingContext2D, bitmap: ImageBitmap, wm: ImageOverlay, frame: Size) {
  const width = (frame.width * wm.widthPct) / 100;
  const height = (width * bitmap.height) / bitmap.width;
  const { x, y } = placeBox(wm.position, frame, { width, height });
  ctx.save();
  ctx.globalAlpha = clamp(wm.opacity, 0, 1);
  ctx.drawImage(bitmap, x, y, width, height);
  ctx.restore();
}

function drawText(ctx: OffscreenCanvasRenderingContext2D, t: TextOverlay, frame: Size) {
  const lines = t.text.split("\n").map((l) => l.trim());
  const widest = (px: number) => {
    ctx.font = TEXT_FONT(px);
    return Math.max(0, ...lines.map((l) => ctx.measureText(l).width));
  };
  const px = textFontPx(t, frame, widest);
  const pad = px * PADDING_EM;
  const lineH = px * LINE_HEIGHT_EM;
  const box = { width: widest(px) + pad * 2, height: lineH * lines.length + pad * 2 };
  const { x, y } = placeBox(t.position, frame, box);
  ctx.save();
  if (t.box) {
    ctx.fillStyle = BOX_COLOR;
    ctx.fillRect(x, y, box.width, box.height);
  }
  ctx.font = TEXT_FONT(px);
  ctx.fillStyle = t.color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  lines.forEach((line, i) => ctx.fillText(line, x + box.width / 2, y + pad + lineH * (i + 0.5)));
  ctx.restore();
}

/** Draws the watermark, then the text on top, into one transparent canvas the size of the frame. Null when there is nothing to draw (blank text counts as nothing). Rejects with `InvalidEditError` when the watermark image cannot be decoded. */
export async function renderOverlayFrame(
  text: TextOverlay | null,
  watermark: ImageOverlay | null,
  frame: Size,
): Promise<OffscreenCanvas | null> {
  const drawnText = text && text.text.trim() ? text : null;
  if (!drawnText && !watermark) return null;
  const size = { width: Math.round(frame.width), height: Math.round(frame.height) };
  const canvas = new OffscreenCanvas(size.width, size.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is not available");
  if (watermark) {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(watermark.image);
    } catch {
      throw new InvalidEditError("The watermark image can't be read. Use a PNG or JPG file.");
    }
    try {
      drawWatermark(ctx, bitmap, watermark, size);
    } finally {
      bitmap.close();
    }
  }
  if (drawnText) drawText(ctx, drawnText, size);
  return canvas;
}
