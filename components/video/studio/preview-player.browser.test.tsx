import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { BASE_RECIPE } from "@/lib/video/recipe";
import { makeTestClip } from "@/lib/video/test-utils/make-clip";
import { useVideoStore, type QualityState } from "@/store/useVideoStore";
import { PreviewPlayer } from "./preview-player";
import { Timeline } from "./timeline";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const INFO = {
  durationSec: 6,
  startSec: 0,
  width: 1280,
  height: 720,
  rotation: 0 as const,
  videoCodec: "avc1",
  audioCodec: "mp4a",
  hasAudio: true,
  readableByMediabunny: true,
};

let host: HTMLDivElement;
let root: Root;

async function render(el: ReactElement) {
  await act(async () => root.render(el));
}

beforeEach(() => {
  host = document.createElement("div");
  host.style.width = "800px";
  host.style.height = "500px";
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

function showPlayer(quality: Partial<QualityState>) {
  const file = new File([new Uint8Array(1000)], "clip.mp4", { type: "video/mp4" });
  useVideoStore.setState((s) => ({
    load: { kind: "ready", file, info: INFO, previewUrl: null, proxy: false },
    quality: { ...s.quality, enabled: true, mode: "original", url: null, ...quality },
  }));
  return render(createElement(PreviewPlayer, { file, info: INFO, previewUrl: null, proxy: false }));
}

describe("PreviewPlayer", () => {
  test("the sample's estimated size shows only while that sample is ready, never an older one's", async () => {
    await showPlayer({ status: "ready", estimatedBytes: 5_000_000 });
    expect(host.textContent).toContain("Estimated size 5.00 MB");
    // New settings: a new sample is on its way; the old number is no longer this clip's.
    await act(async () => useVideoStore.setState((s) => ({ quality: { ...s.quality, status: "idle" } })));
    expect(host.textContent).not.toContain("Estimated size");
    await act(async () => useVideoStore.setState((s) => ({ quality: { ...s.quality, status: "working" } })));
    expect(host.textContent).not.toContain("Estimated size");
    await act(async () =>
      useVideoStore.setState((s) => ({ quality: { ...s.quality, status: "ready", estimatedBytes: 2_500_000 } }))
    );
    expect(host.textContent).toContain("Estimated size 2.50 MB");
  });
});

describe("without playback (the browser can't play the file and no proxy could be made)", () => {
  test("the preview shows an icon and a short explanation, not placeholder boxes that never fill", async () => {
    await showPlayer({ enabled: false });
    const box = host.querySelector('[data-testid="no-playback"]') as HTMLElement;
    expect(box).not.toBeNull();
    expect(box.querySelector("svg")).not.toBeNull();
    expect(box.textContent).toContain("No preview in this browser");
    expect(box.textContent).toContain("This browser can't play this file, but it can still be converted.");
    expect(box.querySelectorAll("div:empty")).toHaveLength(0);
  });

  test("the timeline says it has no thumbnails instead of a bare strip", async () => {
    const file = new File([new Uint8Array(1000)], "clip.avi", { type: "video/x-msvideo" });
    const info = { ...INFO, readableByMediabunny: false };
    useVideoStore.setState((s) => ({
      load: { kind: "ready", file, info, previewUrl: null, proxy: false },
      recipe: { ...s.recipe, trim: null },
    }));
    await render(createElement(Timeline, { file, info }));
    const track = host.querySelector('[data-testid="timeline-track"]') as HTMLElement;
    expect(track.textContent).toContain("No thumbnails for this video");
    expect(track.querySelector("svg")).not.toBeNull();
    // The trim handles and the playhead still work on it.
    expect(host.querySelectorAll('[role="slider"]')).toHaveLength(3);
  });
});

describe("overlay on the live preview", () => {
  const CLIP = { ...INFO, durationSec: 1, width: 640, height: 360, hasAudio: false, audioCodec: null };

  /** The preview canvas's pixel at (x, y) of its 640×360 backing store. */
  function pixel(x: number, y: number): [number, number, number] {
    const canvas = host.querySelector("canvas") as HTMLCanvasElement;
    const d = canvas.getContext("2d")!.getImageData(x, y, 1, 1).data;
    return [d[0], d[1], d[2]];
  }
  const isRed = ([r, g, b]: [number, number, number]) => r > 200 && g < 60 && b < 60;
  /** Red under the text's half-black box. */
  const isBoxed = ([r, g, b]: [number, number, number]) => r > 60 && r < 160 && g < 60 && b < 60;

  async function until(check: () => boolean, what: string) {
    for (let i = 0; i < 100 && !check(); i++) await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(check(), what).toBe(true);
  }

  test("the text box is drawn at its anchor, scaled from the output size, and moves with it", async () => {
    const file = await makeTestClip({ seconds: 1, width: 640, height: 360, audio: false, pattern: "solid-red" });
    const url = URL.createObjectURL(file);
    try {
      const text = { text: "Hello", sizePct: 10, color: "#ffffff", box: true, position: { anchor: "bottom" as const } };
      useVideoStore.setState((s) => ({
        load: { kind: "ready", file, info: CLIP, previewUrl: url, proxy: false },
        // A 1280×720 output: the overlay is drawn at that size and scaled onto the 640×360 preview.
        recipe: { ...BASE_RECIPE, frame: { kind: "exact", width: 1280, height: 720, fit: "cover" }, text },
        quality: { ...s.quality, enabled: false, url: null },
        currentTime: 0,
      }));
      await render(createElement(PreviewPlayer, { file, info: CLIP, previewUrl: url, proxy: false }));
      const canvas = host.querySelector("canvas") as HTMLCanvasElement;
      expect([canvas.width, canvas.height]).toEqual([960, 540]);

      // Box: 1.9 em tall at 72 px (10 % of 720), 4 % margin; its bottom padding sits at y ≈ 685 of 720.
      const at = (x: number, y: number) => pixel(Math.round((x * 960) / 1280), Math.round((y * 540) / 720));
      // The clip's first frame is drawn first; then the overlay arrives.
      await until(() => isRed(at(640, 40)), `red picture: ${at(640, 40)}`);
      await until(() => isRed(at(640, 40)) && isBoxed(at(640, 680)), `boxed bottom centre: ${at(640, 680)}`);

      await act(async () =>
        useVideoStore.setState((s) => ({ recipe: { ...s.recipe, text: { ...text, position: { anchor: "top-left" } } } }))
      );
      await until(() => isBoxed(at(40, 160)) && isRed(at(640, 680)), `boxed top left: ${at(40, 160)}`);
    } finally {
      await act(async () => root.render(createElement("div")));
      URL.revokeObjectURL(url);
    }
  });

  test("a logo that can't be drawn says so on the preview instead of vanishing silently", async () => {
    const file = await makeTestClip({ seconds: 1, width: 640, height: 360, audio: false, pattern: "solid-red" });
    const url = URL.createObjectURL(file);
    const warn = console.warn;
    const warnings: unknown[][] = [];
    console.warn = (...args: unknown[]) => void warnings.push(args);
    try {
      const image = new Blob(["not a picture"], { type: "image/png" });
      const watermark = { image, widthPct: 20, opacity: 1, position: { anchor: "bottom-right" as const } };
      useVideoStore.setState((s) => ({
        load: { kind: "ready", file, info: CLIP, previewUrl: url, proxy: false },
        recipe: { ...BASE_RECIPE, watermark },
        quality: { ...s.quality, enabled: false, url: null },
        currentTime: 0,
      }));
      await render(createElement(PreviewPlayer, { file, info: CLIP, previewUrl: url, proxy: false }));
      const chip = () => host.textContent?.includes("Text and logo can't be previewed") ?? false;
      await until(chip, "the can't-preview chip");
      expect(warnings.length).toBeGreaterThan(0);

      // Taking the logo away clears the chip.
      await act(async () => useVideoStore.setState((s) => ({ recipe: { ...s.recipe, watermark: null } })));
      await until(() => !chip(), "the chip cleared");
    } finally {
      console.warn = warn;
      await act(async () => root.render(createElement("div")));
      URL.revokeObjectURL(url);
    }
  });
});
