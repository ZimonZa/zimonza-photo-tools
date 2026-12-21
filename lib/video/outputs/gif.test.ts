import { describe, expect, test } from "vitest";
import type { VideoInfo } from "@/lib/video/engines/types";
import { ExportCanceledError, OutputUnsupportedError } from "@/lib/video/errors";
import type { ExportOptions, ExportResult, ExportStatus, FallbackQuestion } from "@/lib/video/export";
import { resolveFrame, type OutputFrame } from "@/lib/video/frame";
import { estimateGifBytes, exportGif, GIF_OPTIONS, gifFrame, type GifDeps } from "@/lib/video/outputs/gif";
import { BASE_RECIPE, MB, type EditRecipe } from "@/lib/video/recipe";

const INFO: VideoInfo = {
  durationSec: 10,
  startSec: 0,
  width: 1920,
  height: 1080,
  rotation: 0,
  videoCodec: "avc",
  audioCodec: "aac",
  hasAudio: true,
  readableByMediabunny: true,
};

const file = new File([new Uint8Array(1)], "Trip.MOV");
const recipe = (partial: Partial<EditRecipe> = {}): EditRecipe => ({ ...BASE_RECIPE, file, ...partial });

/** The size an engine makes for this frame. */
function sizeOf(r: EditRecipe, frame: OutputFrame, info = INFO) {
  return resolveFrame({ width: info.width, height: info.height }, r.rotate, r.crop, frame).base;
}

describe("GIF_OPTIONS", () => {
  test("offers the agreed frame rates and widths", () => {
    expect(GIF_OPTIONS).toEqual({ fps: [10, 15], widths: [320, 480, 640], defaultFps: 10, defaultWidth: 480, warnBytes: 15 * MB });
  });
});

describe("estimateGifBytes", () => {
  const base = { width: 480, height: 270, fps: 10, durationSec: 5 };

  test("is a positive whole number of bytes", () => {
    const bytes = estimateGifBytes(base);
    expect(bytes).toBeGreaterThan(0);
    expect(Number.isInteger(bytes)).toBe(true);
  });

  test("grows with width, height, frame rate and length", () => {
    const at = estimateGifBytes(base);
    expect(estimateGifBytes({ ...base, width: 640 })).toBeGreaterThan(at);
    expect(estimateGifBytes({ ...base, height: 360 })).toBeGreaterThan(at);
    expect(estimateGifBytes({ ...base, fps: 15 })).toBeGreaterThan(at);
    expect(estimateGifBytes({ ...base, durationSec: 6 })).toBeGreaterThan(at);
  });

  test("never shrinks as any input grows", () => {
    let prev = 0;
    for (let d = 0.1; d < 30; d += 0.37) {
      const bytes = estimateGifBytes({ ...base, durationSec: d });
      expect(bytes).toBeGreaterThanOrEqual(prev);
      prev = bytes;
    }
  });
});

describe("gifFrame", () => {
  test("scales a landscape picture to the width, keeping its shape", () => {
    const r = recipe();
    expect(sizeOf(r, gifFrame(r, INFO, 480))).toEqual({ width: 480, height: 270 });
  });

  test("a portrait picture gets the width and an even height", () => {
    const r = recipe();
    const portrait = { ...INFO, width: 1080, height: 1920 };
    expect(sizeOf(r, gifFrame(r, portrait, 480), portrait)).toEqual({ width: 480, height: 852 });
  });

  test("never enlarges a narrower picture", () => {
    const r = recipe();
    const small = { ...INFO, width: 320, height: 180 };
    expect(sizeOf(r, gifFrame(r, small, 480), small)).toEqual({ width: 320, height: 180 });
  });

  test("follows the turn and the crop", () => {
    const turned = recipe({ rotate: 90 });
    expect(sizeOf(turned, gifFrame(turned, INFO, 480))).toEqual({ width: 480, height: 852 });
    const cropped = recipe({ crop: { left: 100, top: 40, width: 1000, height: 1000 } });
    expect(sizeOf(cropped, gifFrame(cropped, INFO, 320))).toEqual({ width: 320, height: 320 });
  });

  test("keeps an exact frame's shape and fit, at most its own size", () => {
    const square = recipe({ frame: { kind: "exact", width: 1080, height: 1080, fit: "blur" } });
    const frame = gifFrame(square, INFO, 480);
    expect(frame).toEqual({ kind: "exact", width: 480, height: 480, fit: "blur" });
    const tiny = recipe({ frame: { kind: "exact", width: 300, height: 200, fit: "cover" } });
    expect(gifFrame(tiny, INFO, 480)).toEqual({ kind: "exact", width: 300, height: 200, fit: "cover" });
  });

  test("starts from the resized output: a capped long side or a percent", () => {
    const capped = recipe({ frame: { kind: "source", maxLongSide: 400 } });
    expect(sizeOf(capped, gifFrame(capped, INFO, 640))).toEqual({ width: 400, height: 224 });
    const half = recipe({ frame: { kind: "percent", percent: 25 } });
    expect(sizeOf(half, gifFrame(half, INFO, 640))).toEqual({ width: 480, height: 270 });
  });

  test("an odd width is rounded down to even", () => {
    const r = recipe();
    expect(sizeOf(r, gifFrame(r, INFO, 161)).width).toBe(160);
  });
});

describe("exportGif", () => {
  const video = new Blob([new Uint8Array(10)], { type: "video/mp4" });
  const result: ExportResult = {
    blob: video,
    fileName: "x.mp4",
    parts: [{ blob: video, fileName: "x.mp4", startSec: 0, endSec: 1 }],
    engine: "webcodecs",
    width: 480,
    height: 270,
    attempts: 1,
    steppedDown: false,
    elapsedMs: 1,
    info: INFO,
  };

  function fakes(
    o: { onExport?: (options: ExportOptions) => Promise<void> | void; decodes?: boolean; exportProgress?: number[] } = {}
  ) {
    const calls: { recipe: EditRecipe; options: ExportOptions }[] = [];
    const encoded: { video: Blob; fps: number }[] = [];
    const decodeAsked: string[] = [];
    let probes = 0;
    const deps: GifDeps = {
      canDecode: async (kind) => {
        decodeAsked.push(kind);
        return o.decodes ?? true;
      },
      probe: async () => {
        probes++;
        return INFO;
      },
      exportVideo: async (r, options) => {
        calls.push({ recipe: r, options });
        for (const p of o.exportProgress ?? [0.5, 1]) options.onProgress?.(p);
        await o.onExport?.(options);
        return result;
      },
      encodeGif: async (v, { fps, onProgress }) => {
        encoded.push({ video: v, fps });
        onProgress(0.5);
        onProgress(1);
        return { blob: new Blob(["GIF89a"], { type: "image/gif" }), width: 480, height: 270, frames: 50 };
      },
    };
    return { deps, calls, encoded, decodeAsked, probes: () => probes };
  }

  test("exports a silent, unsplit, high-quality MP4 at the GIF size, then encodes it", async () => {
    const { deps, calls, encoded } = fakes();
    const r = recipe({ container: "webm", splitSec: 10, size: { kind: "target", bytes: 5 * MB }, speed: 2 });
    const gif = await exportGif(r, { fps: 15, width: 480 }, deps);
    expect(calls).toHaveLength(1);
    expect(calls[0].recipe).toEqual({
      ...r,
      muted: true,
      container: "mp4",
      splitSec: null,
      size: { kind: "quality", level: "high" },
      frame: gifFrame(r, INFO, 480),
    });
    expect(encoded).toEqual([{ video, fps: 15 }]);
    expect(gif).toMatchObject({ fileName: "Trip-zimonza.gif", width: 480, height: 270, frames: 50 });
    expect(gif.blob.type).toBe("image/gif");
  });

  test("progress: the export fills 0 to 0.6, the frames 0.6 to 1", async () => {
    const { deps } = fakes();
    const seen: number[] = [];
    await exportGif(recipe(), { fps: 10, width: 480, onProgress: (p) => seen.push(p) }, deps);
    expect(seen.map((p) => Math.round(p * 100) / 100)).toEqual([0.3, 0.6, 0.8, 1]);
  });

  test("progress never goes back when the export restarts on the backup engine", async () => {
    const { deps } = fakes({ exportProgress: [0.5, 0.8, 0.1, 0.4, 1] });
    const seen: number[] = [];
    await exportGif(recipe(), { fps: 10, width: 480, onProgress: (p) => seen.push(p) }, deps);
    expect(seen.map((p) => Math.round(p * 100) / 100)).toEqual([0.3, 0.48, 0.48, 0.48, 0.6, 0.8, 1]);
  });

  test("a browser that can't decode the picture rejects at once, before any probe or export", async () => {
    const { deps, calls, encoded, decodeAsked, probes } = fakes({ decodes: false });
    const run = exportGif(recipe(), { fps: 10, width: 480 }, deps);
    await expect(run).rejects.toBeInstanceOf(OutputUnsupportedError);
    await expect(run).rejects.toThrow("This browser can't make GIFs. Try Chrome, Edge or Safari.");
    expect(decodeAsked).toEqual(["video"]);
    expect(probes()).toBe(0);
    expect(calls).toHaveLength(0);
    expect(encoded).toHaveLength(0);
  });

  test("passes the status and the slow-engine question through", async () => {
    const statuses: ExportStatus[] = [];
    const questions: FallbackQuestion[] = [];
    const { deps } = fakes({
      onExport: async (options) => {
        options.onStatus?.({ phase: "encoding", engine: "webcodecs", attempt: 1 });
        await options.confirmFallback?.({ reason: "slow", estimatedSec: 9 });
      },
    });
    await exportGif(
      recipe(),
      {
        fps: 10,
        width: 480,
        onStatus: (s) => statuses.push(s),
        confirmFallback: async (q) => {
          questions.push(q);
          return "continue";
        },
      },
      deps
    );
    expect(statuses).toEqual([{ phase: "encoding", engine: "webcodecs", attempt: 1 }]);
    expect(questions).toEqual([{ reason: "slow", estimatedSec: 9 }]);
  });

  test("an aborted signal rejects with ExportCanceledError before any work", async () => {
    const { deps, calls } = fakes();
    const controller = new AbortController();
    controller.abort();
    await expect(exportGif(recipe(), { fps: 10, width: 480, signal: controller.signal }, deps)).rejects.toBeInstanceOf(
      ExportCanceledError
    );
    expect(calls).toHaveLength(0);
  });

  test("aborting during the export stops before the frames are encoded", async () => {
    const controller = new AbortController();
    const { deps, encoded } = fakes({ onExport: () => controller.abort() });
    await expect(exportGif(recipe(), { fps: 10, width: 480, signal: controller.signal }, deps)).rejects.toBeInstanceOf(
      ExportCanceledError
    );
    expect(encoded).toHaveLength(0);
  });

  test("rejects a frame rate or width it can't make", async () => {
    const { deps } = fakes();
    await expect(exportGif(recipe(), { fps: 0, width: 480 }, deps)).rejects.toBeInstanceOf(RangeError);
    await expect(exportGif(recipe(), { fps: 10, width: 8 }, deps)).rejects.toBeInstanceOf(RangeError);
  });
});
