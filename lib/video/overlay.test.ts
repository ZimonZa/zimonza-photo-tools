import { describe, expect, test } from "vitest";
import { placeBox, textFontPx } from "@/lib/video/overlay";
import type { TextOverlay } from "@/lib/video/recipe";

describe("placeBox", () => {
  const frame = { width: 1000, height: 2000 };
  const box = { width: 100, height: 50 };

  test("anchors sit inside the margin", () => {
    expect(placeBox({ anchor: "top-left" }, frame, box)).toEqual({ x: 40, y: 40 });
    expect(placeBox({ anchor: "center" }, frame, box)).toEqual({ x: 450, y: 975 });
    expect(placeBox({ anchor: "bottom-right" }, frame, box)).toEqual({ x: 860, y: 1910 });
  });

  test("a free position centres the box and stays inside the frame", () => {
    expect(placeBox({ x: 0, y: 0 }, frame, box)).toEqual({ x: 0, y: 0 });
    expect(placeBox({ x: 0.5, y: 0.5 }, frame, box)).toEqual({ x: 450, y: 975 });
    expect(placeBox({ x: 1, y: 1 }, frame, box)).toEqual({ x: 900, y: 1950 });
  });
});

describe("textFontPx", () => {
  const text = (over: Partial<TextOverlay> = {}): TextOverlay => ({
    text: "hello",
    sizePct: 10,
    color: "#ffffff",
    box: false,
    position: { anchor: "bottom" },
    ...over,
  });

  test("short text keeps its size", () => {
    expect(textFontPx(text(), { width: 1080, height: 1920 }, (px) => px)).toBe(108);
  });

  test("long text shrinks to fit", () => {
    const frame = { width: 1080, height: 1920 };
    const px = textFontPx(text(), frame, (p) => p * 30);
    expect(px * 30).toBeLessThanOrEqual(0.92 * 1080);
    expect(px).toBeLessThan(108);
    expect(px).toBeGreaterThan(0);
  });
});
