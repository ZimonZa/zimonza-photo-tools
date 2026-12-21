import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createJobQueue } from "@/lib/video/engines/job-queue";
import type { VideoInfo } from "@/lib/video/engines/types";
import { ExportCanceledError, NoEngineError, OutputUnsupportedError, TargetNotReachedError } from "@/lib/video/errors";
import type { ExportOptions, ExportResult, FallbackAnswer, SamplePreview } from "@/lib/video/export";
import { describeExportError } from "@/lib/video/messages";
import { GIF_OPTIONS, type GifOptions, type GifResult } from "@/lib/video/outputs/gif";
import type { FrameFormat, GrabFrameOptions } from "@/lib/video/outputs/frame";
import { MP3_BITRATES, type Mp3Options } from "@/lib/video/outputs/mp3";
import { outputToClipTime } from "@/lib/video/outputs/time-map";
import { PLATFORM_LIMITS } from "@/lib/video/presets";
import { planOutput } from "@/lib/video/plan-output";
import { EDIT_LIMITS, MB, type EditRecipe } from "@/lib/video/recipe";
import {
  activeClipOf,
  createVideoStore,
  orderedClips,
  planInputsOf,
  QUALITY_DEBOUNCE_MS,
  type ProbeStatus,
  type VideoStoreDeps,
} from "@/store/useVideoStore";

const INFO: VideoInfo = {
  durationSec: 60,
  startSec: 0,
  width: 1920,
  height: 1080,
  rotation: 0,
  videoCodec: "avc1",
  audioCodec: "mp4a",
  hasAudio: true,
  readableByMediabunny: true,
};

const file = (name = "a.mp4") => new File(["x"], name, { type: "video/mp4" });

interface Deferred<T> {
  promise: Promise<T>;
  resolve(v: T): void;
  reject(e: unknown): void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const result = (blob = new Blob(["out"])): ExportResult => ({
  blob,
  fileName: "a-zimonza.mp4",
  parts: [{ blob, fileName: "a-zimonza.mp4", startSec: 0, endSec: INFO.durationSec }],
  engine: "webcodecs",
  width: 1920,
  height: 1080,
  attempts: 1,
  steppedDown: false,
  elapsedMs: 10,
  info: INFO,
});
const gifResult = (): GifResult => ({
  blob: new Blob(["gif"], { type: "image/gif" }),
  fileName: "a-zimonza.gif",
  width: 480,
  height: 270,
  frames: 30,
});
const mp3Result = () => ({ blob: new Blob(["mp3"], { type: "audio/mpeg" }), fileName: "a-zimonza.mp3" });
type Grabbed = { blob: Blob; fileName: string; width: number; height: number };
const grabbed = (format: FrameFormat = "jpeg"): Grabbed => ({
  blob: new Blob(["frame"], { type: `image/${format}` }),
  fileName: `a-zimonza-frame.${format === "jpeg" ? "jpg" : "png"}`,
  width: 1920,
  height: 1080,
});
const sample = (bytes = 5_000_000): SamplePreview =>
  ({ blob: new Blob(["s"]), window: { start: 0, end: 3 }, estimatedBytes: bytes, plan: {} }) as unknown as SamplePreview;

let urlCount = 0;
function makeDeps(over: Partial<VideoStoreDeps> = {}) {
  const revoked: string[] = [];
  const deps: VideoStoreDeps = {
    probe: vi.fn(async () => INFO),
    canPlay: vi.fn(async () => true),
    makeProxy: vi.fn(async () => null),
    exportVideo: vi.fn(async () => result()),
    previewSample: vi.fn(async () => sample()),
    exportGif: vi.fn(async () => gifResult()),
    exportMp3: vi.fn(async () => mp3Result()),
    grabFrame: vi.fn(async (_r: EditRecipe, _t: number, format: FrameFormat) => grabbed(format)),
    zipParts: vi.fn(async () => new Blob(["zip"])),
    saveFile: vi.fn(async () => {}),
    objectUrl: vi.fn(() => `blob:${++urlCount}`),
    revoke: vi.fn((u: string) => void revoked.push(u)),
    isMobile: vi.fn(() => false),
    now: vi.fn(() => 1000),
    ...over,
  };
  return { deps, revoked };
}

async function ready(over: Partial<VideoStoreDeps> = {}) {
  const made = makeDeps(over);
  const store = createVideoStore(made.deps);
  await store.getState().openFile(file());
  return { ...made, store };
}

beforeEach(() => {
  vi.useFakeTimers();
  urlCount = 0;
});
afterEach(() => vi.useRealTimers());

describe("loading", () => {
  test("openFile probes, then uses the file directly when the browser can play it", async () => {
    const { store, deps } = await ready();
    const s = store.getState();
    expect(deps.probe).toHaveBeenCalled();
    expect(s.load.kind).toBe("ready");
    if (s.load.kind !== "ready") throw new Error();
    expect(s.load.proxy).toBe(false);
    expect(s.load.previewUrl).toBe("blob:1");
    expect(s.load.info).toBe(INFO);
  });

  test("unplayable file gets a proxy preview", async () => {
    const proxy = new Blob(["p"]);
    const { store, deps } = await ready({ canPlay: async () => false, makeProxy: vi.fn(async () => proxy) });
    const s = store.getState();
    if (s.load.kind !== "ready") throw new Error("not ready");
    expect(s.load.proxy).toBe(true);
    expect(s.load.previewUrl).toBe("blob:1");
    expect(deps.objectUrl).toHaveBeenCalledWith(proxy);
  });

  test("unplayable and no proxy → thumbnails-only (previewUrl null), not an error", async () => {
    const { store } = await ready({ canPlay: async () => false, makeProxy: async () => null });
    const s = store.getState();
    expect(s.load.kind).toBe("ready");
    if (s.load.kind === "ready") {
      expect(s.load.previewUrl).toBeNull();
      expect(s.load.proxy).toBe(false);
    }
  });

  test("probe failure → error state with message", async () => {
    const { store } = await ready({
      probe: async () => {
        throw new Error("bad file");
      },
    });
    const s = store.getState();
    expect(s.load.kind).toBe("error");
    if (s.load.kind === "error") expect(s.load.message).toContain("bad file");
  });

  test("opening a new file revokes old URLs and resets recipe, preset, trim and quality", async () => {
    const { store, revoked } = await ready();
    store.getState().choosePreset("ig-reel");
    store.getState().updateRecipe({ trim: { start: 1, end: 5 }, muted: true });
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS + 10);
    expect(store.getState().quality.url).not.toBeNull();
    const old = store.getState().load;
    const oldPreview = old.kind === "ready" ? old.previewUrl : null;
    const oldSample = store.getState().quality.url;
    await store.getState().openFile(file("b.mp4"));
    const s = store.getState();
    expect(revoked).toContain(oldPreview);
    expect(revoked).toContain(oldSample);
    expect(s.recipe.trim).toBeNull();
    expect(s.recipe.muted).toBe(false);
    expect(s.recipe.frame).toEqual({ kind: "source", maxLongSide: null });
    expect(s.presetId).toBe("custom");
    expect(s.quality.url).toBeNull();
    expect(s.quality.status).toBe("idle");
    expect(s.quality.estimatedBytes).toBeNull();
    expect(s.playhead).toBe(0);
  });
});

describe("recipe and presets", () => {
  test("updateRecipe marks the preset Custom", async () => {
    const { store } = await ready();
    store.getState().choosePreset("ig-reel");
    expect(store.getState().presetId).toBe("ig-reel");
    store.getState().updateRecipe({ muted: true });
    const s = store.getState();
    expect(s.presetId).toBe("custom");
    expect(s.recipe.muted).toBe(true);
    expect(s.recipe.frame).toEqual({ kind: "exact", width: 1080, height: 1920, fit: "cover" });
  });

  test("changing only the fit of a preset's exact frame keeps the preset", async () => {
    const { store } = await ready();
    store.getState().choosePreset("ig-reel");
    const frame = store.getState().recipe.frame;
    if (frame.kind !== "exact") throw new Error("expected an exact frame");
    store.getState().updateRecipe({ frame: { ...frame, fit: "blur" } });
    expect(store.getState().presetId).toBe("ig-reel");
    expect(store.getState().recipe.frame).toEqual({ kind: "exact", width: 1080, height: 1920, fit: "blur" });
    // Back to cover: still the preset.
    store.getState().updateRecipe({ frame: { ...frame, fit: "cover" } });
    expect(store.getState().presetId).toBe("ig-reel");
    // A fit change together with anything else is a hand edit.
    store.getState().updateRecipe({ frame: { ...frame, fit: "blur" }, muted: true });
    expect(store.getState().presetId).toBe("custom");
  });

  test("a new exact size, or a fit on a non-exact frame, still turns the preset Custom", async () => {
    const { store } = await ready();
    store.getState().choosePreset("ig-reel");
    store.getState().updateRecipe({ frame: { kind: "exact", width: 1080, height: 1350, fit: "cover" } });
    expect(store.getState().presetId).toBe("custom");
    store.getState().choosePreset("whatsapp");
    store.getState().updateRecipe({ frame: { kind: "exact", width: 1280, height: 720, fit: "blur" } });
    expect(store.getState().presetId).toBe("custom");
  });

  test("speed is kept within EDIT_LIMITS", async () => {
    const { store } = await ready();
    store.getState().updateRecipe({ speed: 2 });
    expect(store.getState().recipe.speed).toBe(2);
    store.getState().updateRecipe({ speed: 10 });
    expect(store.getState().recipe.speed).toBe(EDIT_LIMITS.maxSpeed);
    store.getState().updateRecipe({ speed: 0.01 });
    expect(store.getState().recipe.speed).toBe(EDIT_LIMITS.minSpeed);
    store.getState().updateRecipe({ speed: Number.NaN });
    expect(store.getState().recipe.speed).toBe(1);
    // Other edits leave the speed alone.
    store.getState().updateRecipe({ speed: 1.5 });
    store.getState().updateRecipe({ muted: true });
    expect(store.getState().recipe.speed).toBe(1.5);
  });

  test("loop is a whole number of plays and volume stays within EDIT_LIMITS", async () => {
    const { store } = await ready();
    store.getState().updateRecipe({ loop: 3 });
    expect(store.getState().recipe.loop).toBe(3);
    store.getState().updateRecipe({ loop: 99 });
    expect(store.getState().recipe.loop).toBe(EDIT_LIMITS.maxLoop);
    store.getState().updateRecipe({ loop: 0 });
    expect(store.getState().recipe.loop).toBe(1);
    store.getState().updateRecipe({ loop: 2.6 });
    expect(store.getState().recipe.loop).toBe(3);
    store.getState().updateRecipe({ volume: 1.5 });
    expect(store.getState().recipe.volume).toBe(1.5);
    store.getState().updateRecipe({ volume: 9 });
    expect(store.getState().recipe.volume).toBe(EDIT_LIMITS.maxVolume);
    store.getState().updateRecipe({ volume: -1 });
    expect(store.getState().recipe.volume).toBe(0);
  });

  test("rotating after a crop remaps the crop", async () => {
    const { store } = await ready({ probe: async () => ({ ...INFO, width: 640, height: 360 }) });
    store.getState().updateRecipe({ crop: { left: 0, top: 0, width: 100, height: 50 } });
    store.getState().updateRecipe({ rotate: 90 });
    expect(store.getState().recipe.crop).toEqual({ left: 310, top: 0, width: 50, height: 100 });
  });

  test("choosePreset form uses targetMb", async () => {
    const { store } = await ready();
    store.getState().setTargetMb(25);
    store.getState().choosePreset("form");
    const s = store.getState();
    expect(s.recipe.size).toEqual({ kind: "target", bytes: 25 * MB });
    expect(s.recipe.container).toBe("mp4");
    expect(s.presetId).toBe("form");
  });

  test("a target set anywhere (the export view) is the Form upload size too", async () => {
    const { store } = await ready();
    store.getState().updateRecipe({ size: { kind: "target", bytes: 3_500_000 } });
    expect(store.getState().targetMb).toBe(3.5);
    // Choosing Form upload later keeps it, instead of going back to the old 10 MB.
    store.getState().choosePreset("form");
    expect(store.getState().recipe.size).toEqual({ kind: "target", bytes: 3_500_000 });
    // A quality size leaves the last target be.
    store.getState().updateRecipe({ size: { kind: "quality", level: "high" } });
    expect(store.getState().targetMb).toBe(3.5);
    store.getState().choosePreset("form");
    expect(store.getState().recipe.size).toEqual({ kind: "target", bytes: 3_500_000 });
  });

  test("a size typed but not usable is held as a message, never in the recipe; a new file or reset clears it", async () => {
    const { store } = await ready();
    const recipe = store.getState().recipe;
    store.getState().setSizeDraftError("That output size is too small. Use at least 16 × 16 pixels.");
    expect(store.getState().sizeDraftError).toBe("That output size is too small. Use at least 16 × 16 pixels.");
    expect(store.getState().recipe).toBe(recipe);
    expect(store.getState().presetId).toBe("custom");
    await store.getState().openFile(file("b.mp4"));
    expect(store.getState().sizeDraftError).toBeNull();
    store.getState().setSizeDraftError("x");
    store.getState().reset();
    expect(store.getState().sizeDraftError).toBeNull();
  });
});

describe("quality sample", () => {
  test("quality default: on for computers, off for phones", () => {
    expect(createVideoStore(makeDeps({ isMobile: () => false }).deps).getState().quality.enabled).toBe(true);
    expect(createVideoStore(makeDeps({ isMobile: () => true }).deps).getState().quality.enabled).toBe(false);
  });

  test("the preview starts on the live Original view", () => {
    expect(createVideoStore(makeDeps().deps).getState().quality.mode).toBe("original");
  });

  test("seek sets the playhead and gives every call its own request id", () => {
    const store = createVideoStore(makeDeps().deps);
    store.getState().seek(5);
    const first = store.getState().seekRequest;
    expect(store.getState().playhead).toBe(5);
    expect(first.time).toBe(5);
    store.getState().seek(5);
    const second = store.getState().seekRequest;
    expect(second.time).toBe(5);
    expect(second.id).not.toBe(first.id);
  });

  test("runs 1 s after the last change and only the latest result is kept", async () => {
    const first = deferred<SamplePreview | null>();
    const second = deferred<SamplePreview | null>();
    const signals: (AbortSignal | undefined)[] = [];
    const previewSample = vi.fn((_r: EditRecipe, _at: number, o: { signal?: AbortSignal }) => {
      signals.push(o.signal);
      return previewSample.mock.calls.length === 1 ? first.promise : second.promise;
    });
    const { store } = await ready({ previewSample });
    store.getState().setPlayhead(12);
    store.getState().updateRecipe({ muted: true });
    await vi.advanceTimersByTimeAsync(300);
    store.getState().updateRecipe({ muted: false, rotate: 180 });
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS - 1);
    expect(previewSample).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(previewSample).toHaveBeenCalledTimes(1);
    expect(previewSample.mock.calls[0][1]).toBe(12);
    expect(previewSample.mock.calls[0][0].file).toBeInstanceOf(File);
    expect(store.getState().quality.status).toBe("working");

    store.getState().updateRecipe({ flipH: true });
    expect(signals[0]?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    expect(previewSample).toHaveBeenCalledTimes(2);

    first.resolve(sample(1));
    second.resolve(sample(7_000_000));
    await vi.advanceTimersByTimeAsync(0);
    const q = store.getState().quality;
    expect(q.status).toBe("ready");
    expect(q.estimatedBytes).toBe(7_000_000);
    expect(q.url).not.toBeNull();
  });

  test("a timeline recipe's sample starts at the playhead's output time; a plain one at the playhead", async () => {
    const previewSample = vi.fn(async () => sample());
    const { store } = await ready({ previewSample });
    // Plain: the clip time as it is.
    store.getState().updateRecipe({ trim: { start: 10, end: 30 } });
    store.getState().setPlayhead(20);
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    expect(previewSample).toHaveBeenLastCalledWith(expect.anything(), 20, expect.anything());
    // 2×: 10 s into the trim plays 5 s into the result.
    store.getState().updateRecipe({ speed: 2 });
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    expect(previewSample).toHaveBeenLastCalledWith(expect.anything(), 5, expect.anything());
    // Reversed: 20 s plays 10 s before the trim's end, at 2× 5 s in; 24 s plays 3 s in.
    store.getState().updateRecipe({ reverse: true });
    store.getState().setPlayhead(24);
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    expect(previewSample).toHaveBeenLastCalledWith(expect.anything(), 3, expect.anything());
    // Any timeline field (here a fade) counts: speed 1, no reverse, playhead 24 is 14 s in.
    store.getState().updateRecipe({ speed: 1, reverse: false, fadeInSec: 1 });
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    expect(previewSample).toHaveBeenLastCalledWith(expect.anything(), 14, expect.anything());
  });

  test("a short loop keeps its sample: the playhead it already holds restarts nothing", async () => {
    const inflight = deferred<SamplePreview | null>();
    let signal: AbortSignal | undefined;
    const previewSample = vi.fn((_r: EditRecipe, _a: number, o: { signal?: AbortSignal }) => {
      signal = o.signal;
      return inflight.promise;
    });
    const { store } = await ready({ previewSample });
    store.getState().updateRecipe({ trim: { start: 3.4, end: 4 } });
    store.getState().setPlayhead(3.4);
    // The 0.6 s loop wraps to its start, again and again, through the debounce and the encode.
    for (let i = 0; i < 6; i++) {
      await vi.advanceTimersByTimeAsync(600);
      store.getState().setPlayhead(3.4);
    }
    expect(previewSample).toHaveBeenCalledTimes(1);
    expect(previewSample.mock.calls[0][1]).toBe(3.4);
    expect(signal?.aborted).toBe(false);
    inflight.resolve(sample(800_000));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().quality).toMatchObject({ status: "ready", estimatedBytes: 800_000 });
  });

  test("a replaced sample url is revoked", async () => {
    const { store, revoked } = await ready();
    store.getState().updateRecipe({ muted: true });
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    const url1 = store.getState().quality.url;
    store.getState().updateRecipe({ muted: false });
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    expect(store.getState().quality.url).not.toBe(url1);
    expect(revoked).toContain(url1);
  });

  test("unavailable when previewSample resolves null", async () => {
    const { store } = await ready({ previewSample: async () => null });
    store.getState().updateRecipe({ muted: true });
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    expect(store.getState().quality.status).toBe("unavailable");
    expect(store.getState().quality.url).toBeNull();
  });

  test("no quality sample while the export view covers the preview; one in progress stops; uncovering schedules one", async () => {
    const inflight = deferred<SamplePreview | null>();
    let signal: AbortSignal | undefined;
    const previewSample = vi.fn((_r: EditRecipe, _a: number, o: { signal?: AbortSignal }) => {
      signal = o.signal;
      return previewSample.mock.calls.length === 1 ? inflight.promise : Promise.resolve(sample(3_000_000));
    });
    const { store } = await ready({ previewSample });
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    expect(store.getState().quality.status).toBe("working");

    store.getState().setPreviewSuspended(true);
    expect(signal?.aborted).toBe(true);
    expect(store.getState().quality.status).toBe("idle");
    // Edits in the export view (format, target) don't start one.
    store.getState().updateRecipe({ container: "webm" });
    store.getState().setPlayhead(2);
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS * 3);
    expect(previewSample).toHaveBeenCalledTimes(1);

    store.getState().setPreviewSuspended(false);
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    expect(previewSample).toHaveBeenCalledTimes(2);
    expect(store.getState().quality).toMatchObject({ status: "ready", estimatedBytes: 3_000_000 });
  });

  test("no quality sample while exporting", async () => {
    const run = deferred<ExportResult>();
    const { store, deps } = await ready({ exportVideo: () => run.promise });
    void store.getState().startExport();
    expect(store.getState().exportState.kind).toBe("running");
    store.getState().updateRecipe({ muted: true });
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS * 3);
    expect(deps.previewSample).not.toHaveBeenCalled();
    run.resolve(result());
  });
});

describe("export", () => {
  test("running → done with url; quality sample stopped first", async () => {
    const inflight = deferred<SamplePreview | null>();
    let sampleSignal: AbortSignal | undefined;
    const run = deferred<ExportResult>();
    let opts!: ExportOptions;
    const { store } = await ready({
      previewSample: (_r, _a, o) => {
        sampleSignal = o.signal;
        return inflight.promise;
      },
      exportVideo: (_r, o) => {
        opts = o;
        return run.promise;
      },
    });
    store.getState().updateRecipe({ muted: true });
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    expect(store.getState().quality.status).toBe("working");

    const p = store.getState().startExport();
    expect(sampleSignal?.aborted).toBe(true);
    expect(store.getState().quality.status).not.toBe("working");
    expect(store.getState().exportState.kind).toBe("running");
    opts.onProgress?.(0.4);
    opts.onStatus?.({ phase: "probing" });
    const s = store.getState().exportState;
    if (s.kind !== "running") throw new Error();
    expect(s.progress).toBe(0.4);
    expect(s.statusText).toBe("Reading the video…");
    expect(s.startedAt).toBe(1000);

    const r = result();
    run.resolve(r);
    await p;
    const done = store.getState().exportState;
    expect(done.kind).toBe("done");
    if (done.kind === "done") {
      expect(done.files).toEqual([{ blob: r.blob, fileName: r.fileName, url: expect.stringMatching(/^blob:/), durationSec: INFO.durationSec }]);
      expect(done.picture).toEqual({ width: r.width, height: r.height });
    }
  });

  test("each encoding pass is recorded and starts its progress from 0", async () => {
    const run = deferred<ExportResult>();
    let opts!: ExportOptions;
    const { store } = await ready({
      exportVideo: (_r, o) => {
        opts = o;
        return run.promise;
      },
    });
    const p = store.getState().startExport();
    const running = () => {
      const s = store.getState().exportState;
      if (s.kind !== "running") throw new Error("not running");
      return s;
    };
    expect(running().attempt).toBe(0);
    opts.onStatus?.({ phase: "encoding", engine: "webcodecs", attempt: 1 });
    opts.onProgress?.(1);
    expect(running()).toMatchObject({ attempt: 1, progress: 1 });
    // The first pass came out too big: a second pass starts over.
    opts.onStatus?.({ phase: "encoding", engine: "webcodecs", attempt: 2 });
    expect(running()).toMatchObject({ attempt: 2, progress: 0 });
    opts.onProgress?.(0.25);
    // Other statuses keep the pass and its progress.
    opts.onStatus?.({ phase: "smaller", width: 640, height: 360, reason: "x" });
    expect(running()).toMatchObject({ attempt: 2, progress: 0.25 });
    run.resolve(result());
    await p;
  });

  test("each pass keeps its own start time; the backup engine's download doesn't count as encoding", async () => {
    const run = deferred<ExportResult>();
    let opts!: ExportOptions;
    let now = 1000;
    const { store } = await ready({
      now: () => now,
      exportVideo: (_r, o) => {
        opts = o;
        return run.promise;
      },
    });
    const p = store.getState().startExport();
    const running = () => {
      const s = store.getState().exportState;
      if (s.kind !== "running") throw new Error("not running");
      return s;
    };
    expect(running()).toMatchObject({ startedAt: 1000, passStartedAt: 1000 });
    now = 2000;
    opts.onStatus?.({ phase: "encoding", engine: "ffmpeg", attempt: 1 });
    expect(running()).toMatchObject({ startedAt: 1000, passStartedAt: 2000 });
    // The pass waits for the engine's download: its clock starts with its first progress after it.
    now = 3000;
    opts.onStatus?.({ phase: "loading-engine", engine: "ffmpeg", loadedBytes: 16_000_000, totalBytes: 32_000_000 });
    expect(running().statusText).toBe("Downloading the video engine… 16.0 of 32.0 MB");
    now = 9000;
    opts.onProgress?.(0.01);
    expect(running()).toMatchObject({ passStartedAt: 9000, statusText: "Encoding with the backup engine — pass 1" });
    now = 12_000;
    opts.onProgress?.(0.3);
    expect(running()).toMatchObject({ passStartedAt: 9000, progress: 0.3 });
    now = 20_000;
    opts.onStatus?.({ phase: "encoding", engine: "ffmpeg", attempt: 2 });
    expect(running()).toMatchObject({ passStartedAt: 20_000, attempt: 2, progress: 0 });
    run.resolve(result());
    await p;
  });

  test("confirmFallback opens the question; answerFallback continue goes on, cancel goes back to idle", async () => {
    for (const answer of ["continue", "cancel"] as const) {
      const { store } = await ready({
        exportVideo: async (_r, o) => {
          if ((await o.confirmFallback!({ reason: "slow", estimatedSec: 90 })) === "cancel") throw new ExportCanceledError();
          return result();
        },
      });
      const p = store.getState().startExport();
      await vi.advanceTimersByTimeAsync(0);
      const s = store.getState().exportState;
      expect(s.kind === "running" && s.confirm).toEqual({ reason: "slow", estimatedSec: 90 });
      store.getState().answerFallback(answer);
      await p;
      expect(store.getState().exportState.kind).toBe(answer === "continue" ? "done" : "idle");
    }
  });

  test("WebM the fast engine can't make: the question offers MP4; Export as MP4 answers mp4 and turns the recipe MP4", async () => {
    let answered: FallbackAnswer | null = null;
    const { store } = await ready({
      exportVideo: async (_r, o) => {
        answered = await o.confirmFallback!({ reason: "This browser can't encode Opus audio for WebM.", estimatedSec: 300, mp4Instead: true });
        return { ...result(), fileName: "a-zimonza.mp4" };
      },
    });
    store.getState().updateRecipe({ container: "webm" });
    const p = store.getState().startExport();
    await vi.advanceTimersByTimeAsync(0);
    const s = store.getState().exportState;
    expect(s.kind === "running" && s.confirm).toMatchObject({ mp4Instead: true, estimatedSec: 300 });
    store.getState().answerFallback("mp4");
    expect(store.getState().recipe.container).toBe("mp4");
    await p;
    expect(answered).toBe("mp4");
    expect(store.getState().exportState.kind).toBe("done");
    // Make WebM anyway keeps WebM.
    store.getState().closeResult();
    store.getState().updateRecipe({ container: "webm" });
    const again = store.getState().startExport();
    await vi.advanceTimersByTimeAsync(0);
    store.getState().answerFallback("continue");
    await again;
    expect(answered).toBe("continue");
    expect(store.getState().recipe.container).toBe("webm");
  });

  test("cancelExport while the question is open answers cancel and returns to idle", async () => {
    let answered: FallbackAnswer | null = null;
    const { store } = await ready({
      exportVideo: async (_r, o) => {
        answered = await o.confirmFallback!({ reason: "slow", estimatedSec: 5 });
        if (answered === "cancel") throw new ExportCanceledError();
        return result();
      },
    });
    const p = store.getState().startExport();
    await vi.advanceTimersByTimeAsync(0);
    store.getState().cancelExport();
    await p;
    expect(answered).toBe("cancel");
    expect(store.getState().exportState.kind).toBe("idle");
  });

  test("cancelExport aborts the signal; canceled → idle", async () => {
    let signal: AbortSignal | undefined;
    const { store } = await ready({
      exportVideo: (_r, o) =>
        new Promise((_res, rej) => {
          signal = o.signal;
          o.signal?.addEventListener("abort", () => rej(new ExportCanceledError()));
        }),
    });
    const p = store.getState().startExport();
    store.getState().cancelExport();
    await p;
    expect(signal?.aborted).toBe(true);
    expect(store.getState().exportState.kind).toBe("idle");
  });

  test("errors map to describeExportError text", async () => {
    const { store } = await ready({
      exportVideo: async () => {
        throw new TargetNotReachedError();
      },
    });
    store.getState().choosePreset("form");
    await store.getState().startExport();
    const s = store.getState().exportState;
    expect(s.kind).toBe("error");
    if (s.kind === "error") {
      expect(s.message).toContain("under 10 MB");
      expect(s.hint).toBeTruthy();
    }
  });

  test("a second startExport while running is ignored", async () => {
    const run = deferred<ExportResult>();
    const { store, deps } = await ready({ exportVideo: vi.fn(() => run.promise) });
    const p1 = store.getState().startExport();
    await store.getState().startExport();
    expect(deps.exportVideo).toHaveBeenCalledTimes(1);
    run.resolve(result());
    await p1;
  });

  test("startExport does nothing when no clip is ready", async () => {
    const { deps } = makeDeps();
    const store = createVideoStore(deps);
    await store.getState().startExport();
    expect(deps.exportVideo).not.toHaveBeenCalled();
    expect(store.getState().exportState.kind).toBe("idle");
  });

  test("closeResult revokes the result url and returns to idle", async () => {
    const { store, revoked } = await ready();
    await store.getState().startExport();
    const s = store.getState().exportState;
    if (s.kind !== "done") throw new Error("not done");
    store.getState().closeResult();
    expect(revoked).toContain(s.files[0].url);
    expect(store.getState().exportState.kind).toBe("idle");
  });

  describe("split into parts", () => {
    /** A result in `count` parts of `partSec` seconds each, named the way the engine names them. */
    const split = (count: number, partSec = 5): ExportResult => {
      const parts = Array.from({ length: count }, (_, i) => ({
        blob: new Blob([`part ${i + 1}`]),
        fileName: `a-zimonza-part${i + 1}.mp4`,
        startSec: i * partSec,
        endSec: (i + 1) * partSec,
      }));
      return { ...result(parts[0].blob), fileName: parts[0].fileName, parts };
    };
    const doneState = (store: Awaited<ReturnType<typeof ready>>["store"]) => {
      const s = store.getState().exportState;
      if (s.kind !== "done") throw new Error("not done");
      return s;
    };

    test("WhatsApp Status sets the Status-length split; a destination preset clears it", async () => {
      const { store } = await ready();
      store.getState().choosePreset("whatsapp-status");
      expect(store.getState().recipe.splitSec).toBe(PLATFORM_LIMITS.whatsappStatusSeconds);
      store.getState().choosePreset("ig-reel");
      expect(store.getState().recipe.splitSec).toBeNull();
    });

    test("the result keeps every part, each with its own url and length, and closeResult revokes them all", async () => {
      const r = split(3);
      const { store, revoked, deps } = await ready({ exportVideo: vi.fn(async () => r) });
      store.getState().updateRecipe({ splitSec: 5 });
      await store.getState().startExport();
      expect(vi.mocked(deps.exportVideo).mock.calls[0][0].splitSec).toBe(5);
      const s = doneState(store);
      expect(s.files.map((f) => [f.fileName, f.blob, f.durationSec])).toEqual(r.parts.map((p) => [p.fileName, p.blob, 5]));
      const urls = s.files.map((f) => f.url);
      expect(new Set(urls).size).toBe(3);
      for (const part of r.parts) expect(deps.objectUrl).toHaveBeenCalledWith(part.blob);
      store.getState().closeResult();
      expect(revoked).toEqual(expect.arrayContaining(urls));
    });

    test("a new export, a new file and reset each revoke every part's url", async () => {
      const { store, revoked } = await ready({ exportVideo: vi.fn(async () => split(2)) });
      const urlsOfDone = () => doneState(store).files.map((f) => f.url);
      await store.getState().startExport();
      let urls = urlsOfDone();
      await store.getState().startExport();
      expect(revoked).toEqual(expect.arrayContaining(urls));
      urls = urlsOfDone();
      await store.getState().openFile(file("b.mp4"));
      expect(revoked).toEqual(expect.arrayContaining(urls));
      await store.getState().startExport();
      urls = urlsOfDone();
      store.getState().reset();
      expect(revoked).toEqual(expect.arrayContaining(urls));
    });

    test("a part status names the part while it runs; each part's pass starts from 0", async () => {
      const run = deferred<ExportResult>();
      let opts!: ExportOptions;
      const { store, deps } = await ready({
        exportVideo: (_r, o) => {
          opts = o;
          return run.promise;
        },
      });
      const p = store.getState().startExport();
      const running = () => {
        const s = store.getState().exportState;
        if (s.kind !== "running") throw new Error("not running");
        return s;
      };
      expect(running().part).toBeUndefined();
      opts.onStatus?.({ phase: "part", index: 1, count: 3 });
      opts.onStatus?.({ phase: "encoding", engine: "webcodecs", attempt: 1 });
      opts.onProgress?.(0.9);
      vi.mocked(deps.now).mockReturnValue(5000);
      opts.onStatus?.({ phase: "part", index: 2, count: 3 });
      // Part 1's 90% and pass don't linger while part 2 gets ready.
      expect(running()).toMatchObject({ part: { index: 2, count: 3 }, statusText: "Part 2 of 3", progress: 0, attempt: 0, passStartedAt: 5000 });
      opts.onStatus?.({ phase: "encoding", engine: "webcodecs", attempt: 1 });
      expect(running()).toMatchObject({ part: { index: 2, count: 3 }, attempt: 1, progress: 0 });
      run.resolve(split(3));
      await p;
    });

    test("downloadZip zips every part and saves the ZIP under the video's name", async () => {
      const zip = deferred<Blob>();
      const zipBlob = new Blob(["zip"]);
      const zipParts = vi.fn(() => zip.promise);
      const saveFile = vi.fn(async () => {});
      const r = split(3);
      const { store } = await ready({ exportVideo: vi.fn(async () => r), zipParts, saveFile });
      await store.getState().startExport();
      const p = store.getState().downloadZip();
      expect(doneState(store).zipping).toBe(true);
      zip.resolve(zipBlob);
      await p;
      expect(zipParts).toHaveBeenCalledWith(r.parts.map((part) => expect.objectContaining({ blob: part.blob, fileName: part.fileName })));
      expect(saveFile).toHaveBeenCalledWith(zipBlob, "a-zimonza.zip");
      expect(doneState(store)).toMatchObject({ zipping: false, zipError: null });
    });

    test("a ZIP that fails says why, and trying again clears it", async () => {
      const zipParts = vi.fn().mockRejectedValueOnce(new Error("Out of memory")).mockResolvedValueOnce(new Blob(["zip"]));
      const saveFile = vi.fn(async () => {});
      const { store } = await ready({ exportVideo: vi.fn(async () => split(2)), zipParts, saveFile });
      await store.getState().startExport();
      await store.getState().downloadZip();
      expect(doneState(store)).toMatchObject({ zipping: false, zipError: "Something went wrong: Out of memory" });
      expect(saveFile).not.toHaveBeenCalled();
      await store.getState().downloadZip();
      expect(doneState(store)).toMatchObject({ zipping: false, zipError: null });
      expect(saveFile).toHaveBeenCalledTimes(1);
    });

    test("a ZIP still being made when the result closes is never saved", async () => {
      const zip = deferred<Blob>();
      const saveFile = vi.fn(async () => {});
      const { store } = await ready({ exportVideo: vi.fn(async () => split(2)), zipParts: () => zip.promise, saveFile });
      await store.getState().startExport();
      const p = store.getState().downloadZip();
      store.getState().closeResult();
      zip.resolve(new Blob(["zip"]));
      await p;
      expect(saveFile).not.toHaveBeenCalled();
      expect(store.getState().exportState.kind).toBe("idle");
    });
  });

  describe("GIF and MP3", () => {
    const running = (store: Awaited<ReturnType<typeof ready>>["store"]) => {
      const s = store.getState().exportState;
      if (s.kind !== "running") throw new Error("not running");
      return s;
    };

    test("the output starts as a video with the GIF and MP3 defaults; setOutput changes what it names; a new file starts over", async () => {
      const { store } = await ready();
      const defaults = { format: "video", gifFps: GIF_OPTIONS.defaultFps, gifWidth: GIF_OPTIONS.defaultWidth, mp3Kbps: Math.max(...MP3_BITRATES) };
      expect(store.getState().output).toEqual(defaults);
      store.getState().setOutput({ format: "gif", gifFps: GIF_OPTIONS.fps[1] });
      expect(store.getState().output).toEqual({ ...defaults, format: "gif", gifFps: GIF_OPTIONS.fps[1] });
      await store.getState().openFile(file("b.mp4"));
      expect(store.getState().output).toEqual(defaults);
    });

    test("a destination preset makes a video again (presets are MP4)", async () => {
      const { store } = await ready();
      store.getState().setOutput({ format: "gif" });
      store.getState().choosePreset("whatsapp-status");
      expect(store.getState().output.format).toBe("video");
    });

    test("GIF: exportGif runs the edits at the chosen frame rate and width, with progress, status and the slow-engine question", async () => {
      const run = deferred<GifResult>();
      let opts!: GifOptions;
      let recipe!: EditRecipe;
      const { store, deps, revoked } = await ready({
        exportGif: vi.fn((r: EditRecipe, o: GifOptions) => {
          recipe = r;
          opts = o;
          return run.promise;
        }),
      });
      store.getState().updateRecipe({ trim: { start: 1, end: 5 } });
      store.getState().setOutput({ format: "gif", gifFps: 15, gifWidth: 320 });
      const p = store.getState().startExport();
      expect(deps.exportVideo).not.toHaveBeenCalled();
      expect(recipe).toMatchObject({ trim: { start: 1, end: 5 }, file: { name: "a.mp4" } });
      expect(opts).toMatchObject({ fps: 15, width: 320 });

      opts.onStatus?.({ phase: "encoding", engine: "webcodecs", attempt: 1 });
      opts.onProgress?.(0.7);
      expect(running(store)).toMatchObject({ progress: 0.7, statusText: "Encoding with the fast engine — pass 1" });
      const answer = opts.confirmFallback!({ reason: "slow", estimatedSec: 60 });
      expect(running(store).confirm).toEqual({ reason: "slow", estimatedSec: 60 });
      store.getState().answerFallback("continue");
      expect(await answer).toBe("continue");
      expect(running(store).confirm).toBeNull();

      const gif = gifResult();
      run.resolve(gif);
      await p;
      const done = store.getState().exportState;
      expect(done).toMatchObject({
        kind: "done",
        format: "gif",
        files: [{ blob: gif.blob, fileName: "a-zimonza.gif", url: expect.stringMatching(/^blob:/), durationSec: null }],
        picture: { width: 480, height: 270 },
      });
      store.getState().closeResult();
      expect(revoked).toContain(done.kind === "done" && done.files[0].url);
    });

    test("MP3: exportMp3 runs at the chosen bitrate; the result is one MP3 with no picture", async () => {
      let opts!: Mp3Options;
      const { store, deps } = await ready({
        exportMp3: vi.fn(async (_r: EditRecipe, o: Mp3Options) => {
          opts = o;
          return mp3Result();
        }),
      });
      store.getState().setOutput({ format: "mp3", mp3Kbps: MP3_BITRATES[0] });
      await store.getState().startExport();
      expect(deps.exportVideo).not.toHaveBeenCalled();
      expect(opts.kbps).toBe(MP3_BITRATES[0]);
      expect(opts.signal).toBeInstanceOf(AbortSignal);
      expect(store.getState().exportState).toMatchObject({
        kind: "done",
        format: "mp3",
        files: [{ fileName: "a-zimonza.mp3", url: expect.stringMatching(/^blob:/), durationSec: null }],
        picture: null,
      });
    });

    test("Cancel stops a GIF and returns to idle", async () => {
      let signal: AbortSignal | undefined;
      const { store } = await ready({
        exportGif: (_r: EditRecipe, o: GifOptions) =>
          new Promise<GifResult>((_res, rej) => {
            signal = o.signal;
            o.signal?.addEventListener("abort", () => rej(new ExportCanceledError()));
          }),
      });
      store.getState().setOutput({ format: "gif" });
      const p = store.getState().startExport();
      expect(store.getState().exportState.kind).toBe("running");
      store.getState().cancelExport();
      await p;
      expect(signal?.aborted).toBe(true);
      expect(store.getState().exportState.kind).toBe("idle");
    });

    test("a muted MP3 is blocked: nothing runs and the export stays idle", async () => {
      const { store, deps } = await ready();
      store.getState().updateRecipe({ muted: true });
      store.getState().setOutput({ format: "mp3" });
      await store.getState().startExport();
      expect(deps.exportMp3).not.toHaveBeenCalled();
      expect(deps.exportVideo).not.toHaveBeenCalled();
      expect(store.getState().exportState.kind).toBe("idle");
    });

    test("a GIF or MP3 that fails shows describeExportError's words (a browser that can't make one, in its own)", async () => {
      const unsupported = new OutputUnsupportedError("This browser can't make GIFs. Try Chrome, Edge or Safari.");
      const noEngine = new NoEngineError("The fast engine can't read this file type.", "The backup engine can't make files this big.");
      const { store } = await ready({
        exportGif: vi.fn().mockRejectedValueOnce(unsupported),
        exportMp3: vi.fn().mockRejectedValueOnce(noEngine),
      });
      store.getState().setOutput({ format: "gif" });
      await store.getState().startExport();
      expect(store.getState().exportState).toEqual({ kind: "error", message: "This browser can't make GIFs. Try Chrome, Edge or Safari." });
      store.getState().closeResult();
      store.getState().setOutput({ format: "mp3" });
      await store.getState().startExport();
      expect(store.getState().exportState).toEqual({ kind: "error", ...describeExportError(noEngine, null) });
    });

    test("a GIF's failure never names the video's target size (it isn't made to one)", async () => {
      const { store } = await ready({ exportGif: vi.fn().mockRejectedValueOnce(new TargetNotReachedError()) });
      store.getState().updateRecipe({ size: { kind: "target", bytes: 2 * MB } });
      store.getState().setOutput({ format: "gif" });
      await store.getState().startExport();
      const failed = store.getState().exportState;
      expect(failed).toMatchObject({ kind: "error", message: "Couldn't get the video under the target." });
      expect(JSON.stringify(failed)).not.toContain("2 MB");
    });
  });
});

describe("opening a file the fast reader can't read", () => {
  const download = (loadedBytes: number, totalBytes: number | null): ProbeStatus => ({
    phase: "loading-engine",
    engine: "ffmpeg",
    loadedBytes,
    totalBytes,
  });

  test("the loading screen says the backup reader is used, then shows its download", async () => {
    const slow = deferred<VideoInfo>();
    let report!: (s: ProbeStatus) => void;
    const { deps } = makeDeps({
      probe: vi.fn((_f: File, onStatus: (s: ProbeStatus) => void) => {
        report = onStatus;
        return slow.promise;
      }),
    });
    const store = createVideoStore(deps);
    const opening = store.getState().openFile(file("a.avi"));
    expect(store.getState().load).toMatchObject({ kind: "probing", statusText: null });
    report({ phase: "probe-fallback", reason: "Fast engine can't read this file: Unsupported container" });
    expect(store.getState().load).toMatchObject({ kind: "probing", statusText: "Reading the video with the backup engine…" });
    report(download(3_200_000, 32_000_000));
    expect(store.getState().load).toMatchObject({
      kind: "probing",
      statusText: "Downloading the video engine… 3.2 of 32.0 MB",
    });
    report(download(1_000_000, null));
    expect(store.getState().load).toMatchObject({ statusText: "Downloading the video engine… 1.0 of ~32 MB" });
    slow.resolve(INFO);
    await opening;
    expect(store.getState().load.kind).toBe("ready");
  });

  test("re-opening during a slow probe: one probe at a time, and the old probe's progress and result are ignored", async () => {
    // The real engine runs one ffmpeg job at a time; the fake probe does the same with the same queue.
    const queue = createJobQueue();
    const gates = [deferred<VideoInfo>(), deferred<VideoInfo>()];
    const reports: ((s: ProbeStatus) => void)[] = [];
    const log: string[] = [];
    const probe = vi.fn((f: File, onStatus: (s: ProbeStatus) => void) => {
      const i = reports.push(onStatus) - 1;
      return queue(async () => {
        log.push(`start ${f.name}`);
        const info = await gates[i].promise;
        log.push(`end ${f.name}`);
        return info;
      });
    });
    const { deps } = makeDeps({ probe });
    const store = createVideoStore(deps);
    const first = store.getState().openFile(file("a.avi"));
    await vi.advanceTimersByTimeAsync(0);
    reports[0](download(5_000_000, 32_000_000));
    store.getState().reset(); // Cancel on the loading screen
    const second = store.getState().openFile(file("b.avi"));
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(["start a.avi"]);

    // The old probe's progress never reaches the new file's screen; the new one's does.
    reports[0](download(9_000_000, 32_000_000));
    expect(store.getState().load).toMatchObject({ kind: "probing", file: { name: "b.avi" }, statusText: null });
    reports[1](download(9_000_000, 32_000_000));
    expect(store.getState().load).toMatchObject({ statusText: "Downloading the video engine… 9.0 of 32.0 MB" });

    gates[0].resolve({ ...INFO, durationSec: 1 });
    await first;
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual(["start a.avi", "end a.avi", "start b.avi"]);
    expect(store.getState().load).toMatchObject({ kind: "probing", file: { name: "b.avi" } });

    gates[1].resolve({ ...INFO, durationSec: 2 });
    await second;
    const s = store.getState().load;
    expect(s.kind === "ready" && [s.file.name, s.info.durationSec]).toEqual(["b.avi", 2]);
  });
});

describe("superseded work", () => {
  test("a superseded openFile (probe resolving late) is discarded", async () => {
    const slow = deferred<VideoInfo>();
    let n = 0;
    const { deps } = makeDeps({ probe: vi.fn(() => (n++ === 0 ? slow.promise : Promise.resolve({ ...INFO, durationSec: 7 }))) });
    const store = createVideoStore(deps);
    const first = store.getState().openFile(file("a.mp4"));
    await store.getState().openFile(file("b.mp4"));
    slow.resolve(INFO);
    await first;
    const s = store.getState().load;
    expect(s.kind === "ready" && s.file.name).toBe("b.mp4");
    expect(s.kind === "ready" && s.info.durationSec).toBe(7);
  });

  test("closing or replacing the clip aborts its probe", async () => {
    const signals: AbortSignal[] = [];
    const probes: Deferred<VideoInfo>[] = [];
    const probe = vi.fn((_f: File, _onStatus: (s: ProbeStatus) => void, signal: AbortSignal) => {
      signals.push(signal);
      return probes[probes.push(deferred<VideoInfo>()) - 1].promise;
    });
    const { deps } = makeDeps({ probe });
    const store = createVideoStore(deps);
    const first = store.getState().openFile(file("a.avi"));
    expect(signals[0].aborted).toBe(false);
    store.getState().reset(); // Cancel on the loading screen
    expect(signals[0].aborted).toBe(true);
    probes[0].reject(new ExportCanceledError());
    await first;
    expect(store.getState().load.kind).toBe("empty");

    const second = store.getState().openFile(file("b.avi"));
    expect(signals[1].aborted).toBe(false);
    const third = store.getState().openFile(file("c.avi"));
    expect(signals[1].aborted).toBe(true);
    probes[1].reject(new ExportCanceledError());
    probes[2].resolve(INFO);
    await Promise.all([second, third]);
    expect(store.getState().load).toMatchObject({ kind: "ready", file: { name: "c.avi" } });
    // A probe that has finished is not aborted later.
    store.getState().reset();
    expect(signals[2].aborted).toBe(false);
  });

  test("a superseded proxy build is aborted and its blob discarded", async () => {
    const proxy = deferred<Blob | null>();
    let signal: AbortSignal | undefined;
    const makeProxy = vi.fn((_f: File, _i: VideoInfo, s: AbortSignal) => {
      signal = s;
      return proxy.promise;
    });
    const { deps } = makeDeps({ canPlay: async () => false, makeProxy });
    const store = createVideoStore(deps);
    const first = store.getState().openFile(file("a.mp4"));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().load.kind).toBe("preparing-preview");
    store.getState().reset();
    expect(signal?.aborted).toBe(true);
    proxy.resolve(new Blob(["p"]));
    await first;
    expect(store.getState().load.kind).toBe("empty");
    expect(deps.objectUrl).not.toHaveBeenCalled();
  });

  test("reset clears the debounce timer and revokes preview, sample and result urls", async () => {
    const { store, deps, revoked } = await ready();
    await store.getState().startExport();
    const done = store.getState().exportState;
    if (done.kind !== "done") throw new Error("not done");
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    const sampleUrl = store.getState().quality.url;
    const load = store.getState().load;
    store.getState().updateRecipe({ muted: true });
    vi.mocked(deps.previewSample).mockClear();
    store.getState().reset();
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS * 3);
    expect(deps.previewSample).not.toHaveBeenCalled();
    expect(revoked).toEqual(expect.arrayContaining([done.files[0].url, sampleUrl, load.kind === "ready" ? load.previewUrl : null]));
    expect(store.getState().load.kind).toBe("empty");
    expect(store.getState().exportState.kind).toBe("idle");
  });

  test("reset during an export aborts it and a late result never reaches state", async () => {
    const run = deferred<ExportResult>();
    let signal: AbortSignal | undefined;
    const { store, deps } = await ready({
      exportVideo: vi.fn((_r, o) => {
        signal = o.signal;
        return run.promise;
      }),
    });
    const p = store.getState().startExport();
    store.getState().reset();
    expect(signal?.aborted).toBe(true);
    run.resolve(result());
    await p;
    expect(store.getState().exportState.kind).toBe("idle");
    expect(deps.objectUrl).toHaveBeenCalledTimes(1); // only the preview url; no result url
  });

  test("opening a file during an open fallback question answers cancel, and a new export is not clobbered", async () => {
    let answered: FallbackAnswer | null = null;
    const second = deferred<ExportResult>();
    let calls = 0;
    const { store } = await ready({
      exportVideo: (_r, o) => {
        if (calls++ > 0) return second.promise;
        return o.confirmFallback!({ reason: "slow", estimatedSec: 5 }).then((ok) => {
          answered = ok;
          throw new ExportCanceledError();
        });
      },
    });
    const p1 = store.getState().startExport();
    await vi.advanceTimersByTimeAsync(0);
    await store.getState().openFile(file("b.mp4"));
    await p1;
    expect(answered).toBe("cancel");
    expect(store.getState().exportState.kind).toBe("idle");

    const p2 = store.getState().startExport();
    expect(store.getState().exportState.kind).toBe("running");
    second.resolve(result());
    await p2;
    expect(store.getState().exportState.kind).toBe("done");
  });

  test("a second confirmFallback call resolves the previous question with cancel", async () => {
    const answers: FallbackAnswer[] = [];
    const { store } = await ready({
      exportVideo: async (_r, o) => {
        void o.confirmFallback!({ reason: "one", estimatedSec: 1 }).then((a) => answers.push(a));
        const ok = await o.confirmFallback!({ reason: "two", estimatedSec: 2 });
        answers.push(ok);
        return result();
      },
    });
    const p = store.getState().startExport();
    await vi.advanceTimersByTimeAsync(0);
    store.getState().answerFallback("continue");
    await p;
    expect(answers).toEqual(["cancel", "continue"]);
  });
});

describe("save frame", () => {
  type GrabCall = { recipe: EditRecipe; at: number; format: FrameFormat; options: GrabFrameOptions; run: Deferred<Grabbed> };
  /** A grabFrame that waits for each call to be resolved by hand. */
  const manualGrab = () => {
    const calls: GrabCall[] = [];
    const grabFrame = vi.fn((recipe: EditRecipe, at: number, format: FrameFormat, options: GrabFrameOptions = {}) => {
      const run = deferred<Grabbed>();
      calls.push({ recipe, at, format, options, run });
      return run.promise;
    });
    return { calls, grabFrame };
  };
  const frameJob = (store: Awaited<ReturnType<typeof ready>>["store"]) => store.getState().frame?.job;

  test("openFrame grabs a JPEG at the output time of the playhead, with progress, then keeps the photo and its URL", async () => {
    const { calls, grabFrame } = manualGrab();
    const { store } = await ready({ grabFrame });
    // Trim 10..30 at 2× speed: clip time 20 plays at (20 - 10) / 2 = 5 s of the output.
    store.getState().updateRecipe({ trim: { start: 10, end: 30 }, speed: 2 });
    store.getState().seek(20);
    store.getState().openFrame();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ at: 5, format: "jpeg", recipe: { file: { name: "a.mp4" }, speed: 2 } });
    expect(store.getState().frame).toMatchObject({ atSec: 5, format: "jpeg", job: { kind: "running", progress: 0 } });

    calls[0].options.onStatus?.({ phase: "encoding", engine: "webcodecs", attempt: 1 });
    calls[0].options.onProgress?.(0.5);
    expect(frameJob(store)).toMatchObject({ kind: "running", progress: 0.5, statusText: "Encoding with the fast engine — pass 1" });
    // The export is untouched.
    expect(store.getState().exportState.kind).toBe("idle");

    const photo = grabbed();
    calls[0].run.resolve(photo);
    await vi.waitFor(() => expect(frameJob(store)?.kind).toBe("done"));
    expect(frameJob(store)).toEqual({
      kind: "done",
      file: { blob: photo.blob, fileName: "a-zimonza-frame.jpg", url: expect.stringMatching(/^blob:/), durationSec: null },
      width: 1920,
      height: 1080,
    });
  });

  test("the live time is the playhead while the video plays", async () => {
    const { store, deps } = await ready();
    store.getState().reportTime(12);
    store.getState().openFrame();
    expect(deps.grabFrame).toHaveBeenCalledWith(expect.anything(), 12, "jpeg", expect.anything());
  });

  test("PNG grabs the same moment again as a PNG: the JPEG's URL is revoked; a grab still running is aborted and its late photo ignored", async () => {
    const { calls, grabFrame } = manualGrab();
    const { store, revoked } = await ready({ grabFrame });
    store.getState().seek(3);
    store.getState().openFrame();
    calls[0].run.resolve(grabbed());
    await vi.waitFor(() => expect(frameJob(store)?.kind).toBe("done"));
    const jpegUrl = (frameJob(store) as { file: { url: string } }).file.url;

    store.getState().setFrameFormat("png");
    expect(revoked).toContain(jpegUrl);
    expect(calls[1]).toMatchObject({ at: 3, format: "png" });
    expect(store.getState().frame).toMatchObject({ format: "png", job: { kind: "running" } });

    store.getState().setFrameFormat("jpeg");
    expect(calls[1].options.signal?.aborted).toBe(true);
    calls[1].run.resolve(grabbed("png"));
    calls[2].run.resolve(grabbed("jpeg"));
    await vi.waitFor(() => expect(frameJob(store)?.kind).toBe("done"));
    expect(store.getState().frame).toMatchObject({ format: "jpeg", job: { file: { fileName: "a-zimonza-frame.jpg" } } });
  });

  test("closeFrame aborts a running grab, revokes the photo's URL and closes; a late photo is never kept", async () => {
    const { calls, grabFrame } = manualGrab();
    const { store, deps, revoked } = await ready({ grabFrame });
    store.getState().openFrame();
    store.getState().closeFrame();
    expect(calls[0].options.signal?.aborted).toBe(true);
    expect(store.getState().frame).toBeNull();
    calls[0].run.resolve(grabbed());
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().frame).toBeNull();
    expect(deps.objectUrl).toHaveBeenCalledTimes(1); // the preview only

    store.getState().openFrame();
    calls[1].run.resolve(grabbed());
    await vi.waitFor(() => expect(frameJob(store)?.kind).toBe("done"));
    const url = (frameJob(store) as { file: { url: string } }).file.url;
    store.getState().closeFrame();
    expect(revoked).toContain(url);
  });

  test("a new file and New video close the dialog and revoke the photo's URL", async () => {
    const { store, revoked } = await ready();
    store.getState().openFrame();
    await vi.waitFor(() => expect(frameJob(store)?.kind).toBe("done"));
    const first = (frameJob(store) as { file: { url: string } }).file.url;
    await store.getState().openFile(file("b.mp4"));
    expect(store.getState().frame).toBeNull();
    expect(revoked).toContain(first);

    store.getState().openFrame();
    await vi.waitFor(() => expect(frameJob(store)?.kind).toBe("done"));
    const second = (frameJob(store) as { file: { url: string } }).file.url;
    store.getState().reset();
    expect(store.getState().frame).toBeNull();
    expect(revoked).toContain(second);
  });

  test("a failed grab shows describeExportError's words, never its own", async () => {
    const noEngine = new NoEngineError("The fast engine can't read this file type.", "The backup engine can't make files this big.");
    const { store } = await ready({ grabFrame: vi.fn().mockRejectedValueOnce(noEngine) });
    store.getState().openFrame();
    await vi.waitFor(() => expect(frameJob(store)?.kind).toBe("error"));
    expect(frameJob(store)).toEqual({ kind: "error", ...describeExportError(noEngine, null) });
  });

  test("the slow-engine question goes to the dialog, and answerFallback answers it", async () => {
    const { calls, grabFrame } = manualGrab();
    const { store } = await ready({ grabFrame });
    store.getState().openFrame();
    const answer = calls[0].options.confirmFallback!({ reason: "slow", estimatedSec: 30 });
    expect(frameJob(store)).toMatchObject({ kind: "running", confirm: { reason: "slow", estimatedSec: 30 } });
    store.getState().answerFallback("continue");
    expect(await answer).toBe("continue");
    expect(frameJob(store)).toMatchObject({ kind: "running", confirm: null });
  });

  test("no quality sample runs while a frame is grabbed; one runs again after", async () => {
    const { calls, grabFrame } = manualGrab();
    const { store, deps } = await ready({ grabFrame });
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    const before = vi.mocked(deps.previewSample).mock.calls.length;
    store.getState().openFrame();
    store.getState().seek(4);
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS * 2);
    expect(vi.mocked(deps.previewSample).mock.calls.length).toBe(before);
    calls[0].run.resolve(grabbed());
    await vi.waitFor(() => expect(frameJob(store)?.kind).toBe("done"));
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    expect(vi.mocked(deps.previewSample).mock.calls.length).toBe(before + 1);
  });

  test("nothing opens while an export runs or before a clip is ready", async () => {
    const run = deferred<ExportResult>();
    const { store, deps } = await ready({ exportVideo: vi.fn(() => run.promise) });
    void store.getState().startExport();
    store.getState().openFrame();
    expect(store.getState().frame).toBeNull();
    const empty = createVideoStore(makeDeps().deps);
    empty.getState().openFrame();
    expect(empty.getState().frame).toBeNull();
    expect(deps.grabFrame).not.toHaveBeenCalled();
  });
});

describe("page entry", () => {
  test("setEntry stores the page's intent and container; reset and a new file keep it", async () => {
    const { store } = await ready();
    expect(store.getState().entry).toEqual({ intent: null, container: null });
    store.getState().setEntry({ intent: "compress", container: null });
    expect(store.getState().entry).toEqual({ intent: "compress", container: null });
    store.getState().reset();
    expect(store.getState().entry).toEqual({ intent: "compress", container: null });
    await store.getState().openFile(file("b.mp4"));
    expect(store.getState().entry).toEqual({ intent: "compress", container: null });
  });

  test("a file opened from a format page gets the page's container; without one it stays MP4", async () => {
    const store = createVideoStore(makeDeps().deps);
    store.getState().setEntry({ intent: "convert", container: "webm" });
    await store.getState().openFile(file());
    expect(store.getState().recipe.container).toBe("webm");
    expect(store.getState().presetId).toBe("custom");

    // A hand edit sticks until the next file, which starts from the page's container again.
    store.getState().updateRecipe({ container: "mp4" });
    expect(store.getState().recipe.container).toBe("mp4");
    await store.getState().openFile(file("b.mp4"));
    expect(store.getState().recipe.container).toBe("webm");

    store.getState().setEntry({ intent: null, container: null });
    await store.getState().openFile(file("c.mp4"));
    expect(store.getState().recipe.container).toBe("mp4");
  });

  const openFrom = async (intent: NonNullable<ReturnType<ReturnType<typeof createVideoStore>["getState"]>["entry"]["intent"]>) => {
    const made = makeDeps();
    const store = createVideoStore(made.deps);
    store.getState().setEntry({ intent, container: null });
    await store.getState().openFile(file());
    return { ...made, store };
  };

  test("To GIF and To MP3 preselect the export's format", async () => {
    expect((await openFrom("gif")).store.getState().output.format).toBe("gif");
    expect((await openFrom("mp3")).store.getState().output.format).toBe("mp3");
  });

  test("Split preselects the WhatsApp Status split", async () => {
    const { store } = await openFrom("split");
    expect(store.getState().recipe.splitSec).toBe(PLATFORM_LIMITS.whatsappStatusSeconds);
  });

  test("Compress starts the size on Target, at the target MB", async () => {
    const { store } = await openFrom("compress");
    expect(store.getState().recipe.size).toEqual({ kind: "target", bytes: Math.round(store.getState().targetMb * MB) });
  });

  test("Save frame opens the frame dialog once the file is ready, grabbing the first frame", async () => {
    const { store, deps } = await openFrom("frame");
    expect(store.getState().frame).toMatchObject({ atSec: 0, format: "jpeg" });
    expect(deps.grabFrame).toHaveBeenCalledTimes(1);
  });

  test("Merge and Convert change nothing else; no intent is a plain video", async () => {
    for (const intent of ["merge", "convert"] as const) {
      const { store } = await openFrom(intent);
      const s = store.getState();
      expect([s.output.format, s.recipe.splitSec, s.recipe.size.kind, s.frame]).toEqual(["video", null, "quality", null]);
    }
  });

  test("each new file starts from the page's choices again", async () => {
    const { store } = await openFrom("gif");
    store.getState().setOutput({ format: "video" });
    await store.getState().openFile(file("b.mp4"));
    expect(store.getState().output.format).toBe("gif");
  });
});

describe("clips", () => {
  /** Each clip's details by file name; anything else is INFO (60 s). */
  const INFOS: Record<string, VideoInfo> = {
    "b.mp4": { ...INFO, durationSec: 30 },
    "c.mp4": { ...INFO, durationSec: 20, width: 640, height: 360 },
  };
  const probeByName = () => vi.fn(async (f: File) => INFOS[f.name] ?? INFO);

  /** Clip 1 is a.mp4; `names` are added after it. */
  async function merged(names: string[], over: Partial<VideoStoreDeps> = {}) {
    const made = makeDeps({ probe: probeByName(), ...over });
    const store = createVideoStore(made.deps);
    await store.getState().openFile(file("a.mp4"));
    await store.getState().addClips(names.map((n) => file(n)));
    return { ...made, store };
  }
  const names = (store: { getState(): Parameters<typeof orderedClips>[0] }) =>
    orderedClips(store.getState()).map((c) => c.file.name);

  test("addClips reads each clip like openFile and keeps recipe.moreClips in step", async () => {
    const gate = deferred<VideoInfo>();
    const probe = vi.fn((f: File) => (f.name === "c.mp4" ? gate.promise : Promise.resolve(INFOS[f.name] ?? INFO)));
    const { deps } = makeDeps({ probe });
    const store = createVideoStore(deps);
    await store.getState().openFile(file("a.mp4"));
    const adding = store.getState().addClips([file("b.mp4"), file("c.mp4")]);
    // Both are on the strip at once; the recipe already lists their files.
    expect(store.getState().clips.map((c) => [c.file.name, c.status])).toEqual([
      ["b.mp4", "probing"],
      ["c.mp4", "probing"],
    ]);
    expect(store.getState().recipe.moreClips.map((c) => [c.file.name, c.trim, c.crop])).toEqual([
      ["b.mp4", null, null],
      ["c.mp4", null, null],
    ]);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().clips[0]).toMatchObject({ status: "ready", info: INFOS["b.mp4"], proxyUrl: "blob:2", proxy: false, error: null });
    expect(store.getState().clips[1]).toMatchObject({ status: "probing", info: null, proxyUrl: null });
    gate.resolve(INFOS["c.mp4"]);
    await adding;
    expect(store.getState().clips[1]).toMatchObject({ status: "ready", info: INFOS["c.mp4"], proxyUrl: "blob:3" });
    // Clip 1 stays where it was: the load state and recipe.file's trim and crop.
    expect(store.getState().load).toMatchObject({ kind: "ready", file: { name: "a.mp4" }, previewUrl: "blob:1" });
    expect(new Set([store.getState().firstClipId, ...store.getState().clips.map((c) => c.id)]).size).toBe(3);
    expect(store.getState().activeClip).toBe(0);
  });

  test("a clip the browser can't play gets a proxy preview", async () => {
    const proxy = new Blob(["p"]);
    const { store, deps } = await merged(["b.mp4"], {
      canPlay: vi.fn(async (f: File) => f.name !== "b.mp4"),
      makeProxy: vi.fn(async () => proxy),
    });
    expect(store.getState().clips[0]).toMatchObject({ status: "ready", proxy: true, proxyUrl: "blob:2" });
    expect(deps.objectUrl).toHaveBeenLastCalledWith(proxy);
  });

  test(`at most EDIT_LIMITS.maxClips (${EDIT_LIMITS.maxClips}) clips in all; files past it are left out`, async () => {
    const many = Array.from({ length: 12 }, (_, i) => `m${i}.mp4`);
    const { store, deps } = await merged(many);
    expect(store.getState().clips).toHaveLength(EDIT_LIMITS.maxClips - 1);
    expect(store.getState().recipe.moreClips).toHaveLength(EDIT_LIMITS.maxClips - 1);
    expect(names(store).slice(-1)).toEqual(["m8.mp4"]);
    vi.mocked(deps.probe).mockClear();
    await store.getState().addClips([file("x.mp4")]);
    expect(store.getState().clips).toHaveLength(EDIT_LIMITS.maxClips - 1);
    expect(deps.probe).not.toHaveBeenCalled();
  });

  test("a file that isn't a video, or can't be read, gives that clip a plain error; the others still load", async () => {
    const { deps } = makeDeps({
      probe: vi.fn(async (f: File) => {
        if (f.name === "bad.mp4") throw new Error("This video's format isn't supported.");
        return INFOS[f.name] ?? INFO;
      }),
    });
    const store = createVideoStore(deps);
    await store.getState().openFile(file("a.mp4"));
    // A text file picked anyway (its type says so) is never probed. A file with no type is.
    const notes = new File(["hi"], "notes.txt", { type: "text/plain" });
    const untyped = new File(["x"], "clip.mkv");
    await store.getState().addClips([notes, file("bad.mp4"), file("b.mp4"), untyped]);
    expect(vi.mocked(deps.probe).mock.calls.map(([f]) => f.name)).toEqual(["a.mp4", "bad.mp4", "b.mp4", "clip.mkv"]);
    expect(store.getState().clips.map((c) => [c.file.name, c.status, c.error])).toEqual([
      ["notes.txt", "error", "That file isn't a video."],
      ["bad.mp4", "error", "This video's format isn't supported."],
      ["b.mp4", "ready", null],
      ["clip.mkv", "ready", null],
    ]);
    expect(store.getState().clips[0]).toMatchObject({ info: null, proxyUrl: null });
  });

  test("addClips does nothing before clip 1 is ready", async () => {
    const { deps } = makeDeps();
    const store = createVideoStore(deps);
    await store.getState().addClips([file("b.mp4")]);
    expect(store.getState().clips).toEqual([]);
    expect(deps.probe).not.toHaveBeenCalled();
  });

  test("removeClip drops a clip and revokes its preview; one still being read stops, and its late result is ignored", async () => {
    const gate = deferred<VideoInfo>();
    const signals: Record<string, AbortSignal> = {};
    const probe = vi.fn((f: File, _s: (s: ProbeStatus) => void, signal: AbortSignal) => {
      signals[f.name] = signal;
      return f.name === "c.mp4" ? gate.promise : Promise.resolve(INFOS[f.name] ?? INFO);
    });
    const { deps, revoked } = makeDeps({ probe });
    const store = createVideoStore(deps);
    await store.getState().openFile(file("a.mp4"));
    const adding = store.getState().addClips([file("b.mp4"), file("c.mp4")]);
    await vi.advanceTimersByTimeAsync(0);
    const bUrl = store.getState().clips[0].proxyUrl;

    store.getState().removeClip(1);
    expect(names(store)).toEqual(["a.mp4", "c.mp4"]);
    expect(store.getState().recipe.moreClips.map((c) => c.file.name)).toEqual(["c.mp4"]);
    expect(revoked).toContain(bUrl);

    store.getState().removeClip(1);
    expect(signals["c.mp4"].aborted).toBe(true);
    gate.resolve(INFOS["c.mp4"]);
    await adding;
    expect(store.getState().clips).toEqual([]);
    expect(store.getState().recipe.moreClips).toEqual([]);
    expect(deps.objectUrl).toHaveBeenCalledTimes(2); // a.mp4 and b.mp4; never c.mp4
  });

  test("removing clip 1 makes clip 2 the first, with its own trim and crop; the only clip can't be removed", async () => {
    const { store, revoked } = await merged(["b.mp4"]);
    const before = store.getState().load;
    const aUrl = before.kind === "ready" ? before.previewUrl : null;
    store.getState().selectClip(1);
    store.getState().setTrim({ start: 2, end: 9 });
    store.getState().setCrop({ left: 0, top: 0, width: 960, height: 1080 });
    const b = store.getState().clips[0];

    store.getState().removeClip(0);
    const s = store.getState();
    expect(s.load).toEqual({ kind: "ready", file: b.file, info: INFOS["b.mp4"], previewUrl: b.proxyUrl, proxy: false });
    expect(s.firstClipId).toBe(b.id);
    expect(s.recipe).toMatchObject({ trim: { start: 2, end: 9 }, crop: { left: 0, top: 0, width: 960, height: 1080 }, moreClips: [] });
    expect(s.clips).toEqual([]);
    expect(s.activeClip).toBe(0);
    expect(aUrl).not.toBeNull();
    expect(revoked).toContain(aUrl);

    store.getState().removeClip(0);
    expect(names(store)).toEqual(["b.mp4"]);
  });

  test("moveClip reorders the clips with their trims and crops, clip 1 included; the selection stays on its clip", async () => {
    const { store } = await merged(["b.mp4", "c.mp4"]);
    const trims = { a: { start: 1, end: 2 }, b: { start: 3, end: 4 }, c: { start: 5, end: 6 } };
    store.getState().setTrim(trims.a);
    store.getState().selectClip(1);
    store.getState().setTrim(trims.b);
    store.getState().selectClip(2);
    store.getState().setTrim(trims.c);
    store.getState().setCrop({ left: 0, top: 0, width: 320, height: 360 });

    // c (selected) to the front: it becomes recipe.file, and stays selected.
    store.getState().moveClip(2, 0);
    let s = store.getState();
    expect(names(store)).toEqual(["c.mp4", "a.mp4", "b.mp4"]);
    expect(s.load).toMatchObject({ kind: "ready", file: { name: "c.mp4" }, info: INFOS["c.mp4"] });
    expect(s.recipe.trim).toEqual(trims.c);
    expect(s.recipe.crop).toEqual({ left: 0, top: 0, width: 320, height: 360 });
    expect(s.recipe.moreClips.map((c) => [c.file.name, c.trim, c.crop])).toEqual([
      ["a.mp4", trims.a, null],
      ["b.mp4", trims.b, null],
    ]);
    expect(s.clips.map((c) => [c.file.name, c.info])).toEqual([
      ["a.mp4", INFO],
      ["b.mp4", INFOS["b.mp4"]],
    ]);
    expect(s.activeClip).toBe(0);
    expect(activeClipOf(s)?.file.name).toBe("c.mp4");

    // Clip 1 to the end: b's neighbour a becomes first. The selection (c) moves with the others.
    store.getState().moveClip(0, 2);
    s = store.getState();
    expect(names(store)).toEqual(["a.mp4", "b.mp4", "c.mp4"]);
    expect(s.recipe.trim).toEqual(trims.a);
    expect(s.activeClip).toBe(2);
    expect(activeClipOf(s)).toMatchObject({ file: { name: "c.mp4" }, trim: trims.c });

    // Moving another clip past the selected one keeps the selection on it.
    store.getState().selectClip(1);
    store.getState().moveClip(2, 0);
    expect(names(store)).toEqual(["c.mp4", "a.mp4", "b.mp4"]);
    expect(activeClipOf(store.getState())?.file.name).toBe("b.mp4");
    expect(store.getState().activeClip).toBe(2);
  });

  test("openCount counts opened files only: moving or removing clip 1 (a new load.file) and other edits leave it", async () => {
    const { store } = await merged(["b.mp4", "c.mp4"]);
    expect(store.getState().openCount).toBe(1);
    store.getState().setTool("crop");
    store.getState().moveClip(1, 0);
    store.getState().moveClip(0, 2);
    store.getState().removeClip(0);
    expect(store.getState().load).toMatchObject({ file: { name: "c.mp4" } });
    // The tool stays as the person left it, and nothing marks a new file.
    expect(store.getState().tool).toBe("crop");
    expect(store.getState().openCount).toBe(1);
    store.getState().reset();
    expect(store.getState().openCount).toBe(1);
    await store.getState().openFile(file("d.mp4"));
    expect(store.getState().openCount).toBe(2);
  });

  test("a clip still being read (or unreadable) never becomes clip 1", async () => {
    const gate = deferred<VideoInfo>();
    const probe = vi.fn((f: File) => (f.name === "c.mp4" ? gate.promise : Promise.resolve(INFOS[f.name] ?? INFO)));
    const { deps } = makeDeps({ probe });
    const store = createVideoStore(deps);
    await store.getState().openFile(file("a.mp4"));
    const adding = store.getState().addClips([file("c.mp4"), file("b.mp4")]);
    await vi.advanceTimersByTimeAsync(0);
    store.getState().moveClip(1, 0);
    store.getState().moveClip(0, 1);
    store.getState().removeClip(0);
    expect(names(store)).toEqual(["a.mp4", "c.mp4", "b.mp4"]);
    // Among the clips after the first it moves freely.
    store.getState().moveClip(1, 2);
    expect(names(store)).toEqual(["a.mp4", "b.mp4", "c.mp4"]);
    gate.reject(new Error("nope"));
    await adding;
    store.getState().moveClip(2, 0);
    expect(names(store)).toEqual(["a.mp4", "b.mp4", "c.mp4"]);
  });

  test("select a clip, then Trim and Crop edit that clip: recipe.moreClips[0], not clip 1", async () => {
    const { store } = await merged(["b.mp4"]);
    store.getState().updateRecipe({ trim: { start: 10, end: 20 } });
    store.getState().seek(15);
    store.getState().selectClip(1);
    // The playhead moves to the selected clip's start (its own time).
    expect(store.getState()).toMatchObject({ activeClip: 1, playhead: 0, currentTime: 0 });
    store.getState().setTrim({ start: 4, end: 12 });
    store.getState().setCrop({ left: 0, top: 0, width: 1080, height: 1080 });
    const s = store.getState();
    expect(s.recipe.moreClips[0]).toMatchObject({ trim: { start: 4, end: 12 }, crop: { left: 0, top: 0, width: 1080, height: 1080 } });
    expect(s.recipe.trim).toEqual({ start: 10, end: 20 });
    expect(s.recipe.crop).toBeNull();
    expect(s.presetId).toBe("custom");
    // Back to clip 1: the playhead goes to its trim start; its edits are its own.
    store.getState().selectClip(0);
    expect(store.getState()).toMatchObject({ activeClip: 0, playhead: 10, currentTime: 10 });
    store.getState().setTrim(null);
    expect(store.getState().recipe.trim).toBeNull();
    expect(store.getState().recipe.moreClips[0].trim).toEqual({ start: 4, end: 12 });
    // Out of range: nothing changes.
    store.getState().selectClip(5);
    expect(store.getState().activeClip).toBe(0);
  });

  test("rotating keeps every clip's crop on the same part of its own picture", async () => {
    const { store } = await merged(["c.mp4"], { probe: vi.fn(async (f: File) => (f.name === "c.mp4" ? INFOS["c.mp4"] : { ...INFO, width: 640, height: 360 })) });
    store.getState().setCrop({ left: 0, top: 0, width: 100, height: 50 });
    store.getState().selectClip(1);
    store.getState().setCrop({ left: 0, top: 0, width: 100, height: 50 });
    store.getState().updateRecipe({ rotate: 90 });
    expect(store.getState().recipe.crop).toEqual({ left: 310, top: 0, width: 50, height: 100 });
    expect(store.getState().recipe.moreClips[0].crop).toEqual({ left: 310, top: 0, width: 50, height: 100 });
  });

  test("the estimate sums the clips, each with its own trim; it waits for every clip to be read", async () => {
    const gate = deferred<VideoInfo>();
    const probe = vi.fn((f: File) => (f.name === "b.mp4" ? gate.promise : Promise.resolve(INFOS[f.name] ?? INFO)));
    const { deps } = makeDeps({ probe });
    const store = createVideoStore(deps);
    await store.getState().openFile(file("a.mp4"));
    const adding = store.getState().addClips([file("b.mp4")]);
    expect(planInputsOf(store.getState())).toEqual({ ready: false, message: "Reading clip 2…" });

    gate.resolve(INFOS["b.mp4"]);
    await adding;
    const single = planOutput(INFO, { ...store.getState().recipe, file: file("a.mp4"), moreClips: [] });
    const inputs = planInputsOf(store.getState());
    if (!inputs?.ready) throw new Error("not ready");
    expect(inputs.moreInfos).toEqual([INFOS["b.mp4"]]);
    const both = planOutput(inputs.info, inputs.recipe, inputs.moreInfos);
    expect(both.durationSec).toBe(60 + 30);
    expect(both.estimatedBytes).toBeGreaterThan(single.estimatedBytes);

    store.getState().selectClip(1);
    store.getState().setTrim({ start: 5, end: 15 });
    const trimmed = planInputsOf(store.getState());
    if (!trimmed?.ready) throw new Error("not ready");
    expect(planOutput(trimmed.info, trimmed.recipe, trimmed.moreInfos).durationSec).toBe(60 + 10);
  });

  test("an unreadable clip blocks the estimate and export until it is removed", async () => {
    const { store, deps } = await merged(["b.mp4"], {
      probe: vi.fn(async (f: File) => {
        if (f.name === "b.mp4") throw new Error("bad");
        return INFO;
      }),
    });
    expect(planInputsOf(store.getState())).toEqual({ ready: false, message: "Clip 2 can't be read. Remove it to export." });
    await store.getState().startExport();
    expect(deps.exportVideo).not.toHaveBeenCalled();
    store.getState().removeClip(1);
    await store.getState().startExport();
    expect(deps.exportVideo).toHaveBeenCalledTimes(1);
  });

  test("export gets every clip in order; the quality sample starts at the selected clip's place in the result", async () => {
    const previewSample = vi.fn(async () => sample());
    const { store, deps } = await merged(["b.mp4"], { previewSample });
    store.getState().updateRecipe({ trim: { start: 10, end: 30 } });
    store.getState().selectClip(1);
    store.getState().setPlayhead(5);
    await vi.advanceTimersByTimeAsync(QUALITY_DEBOUNCE_MS);
    // Clip 1 plays 20 s, then 5 s into clip 2.
    expect(previewSample).toHaveBeenLastCalledWith(expect.anything(), 25, expect.anything());

    await store.getState().startExport();
    const sent = vi.mocked(deps.exportVideo).mock.calls[0][0];
    expect([sent.file.name, ...sent.moreClips.map((c) => c.file.name)]).toEqual(["a.mp4", "b.mp4"]);
    expect(sent.trim).toEqual({ start: 10, end: 30 });
  });

  test("reset and a new file revoke every clip's preview and stop every clip still being read", async () => {
    for (const close of ["reset", "openFile"] as const) {
      const gate = deferred<VideoInfo>();
      const signals: Record<string, AbortSignal> = {};
      const probe = vi.fn((f: File, _s: (s: ProbeStatus) => void, signal: AbortSignal) => {
        signals[f.name] = signal;
        return f.name === "c.mp4" ? gate.promise : Promise.resolve(INFOS[f.name] ?? INFO);
      });
      const { deps, revoked } = makeDeps({ probe });
      const store = createVideoStore(deps);
      await store.getState().openFile(file("a.mp4"));
      const adding = store.getState().addClips([file("b.mp4"), file("c.mp4")]);
      await vi.advanceTimersByTimeAsync(0);
      const load = store.getState().load;
      const urls = [load.kind === "ready" ? load.previewUrl : null, store.getState().clips[0].proxyUrl];

      if (close === "reset") store.getState().reset();
      else await store.getState().openFile(file("d.mp4"));
      expect(revoked, close).toEqual(expect.arrayContaining(urls));
      expect(signals["c.mp4"].aborted, close).toBe(true);
      expect(store.getState()).toMatchObject({ clips: [], activeClip: 0, recipe: { moreClips: [] } });

      gate.resolve(INFOS["c.mp4"]);
      await adding;
      expect(store.getState().clips, close).toEqual([]);
      expect(vi.mocked(deps.objectUrl).mock.calls.length, close).toBe(close === "reset" ? 2 : 3);
    }
  });

  test("Save frame on clip 2 asks for the frame inside clip 2's span of the merged video", async () => {
    const { store, deps } = await merged(["b.mp4"]);
    // Clip 1 plays 10..30 (20 s), so clip 2 (trim 5..25) fills 20..40 of the output.
    store.getState().setTrim({ start: 10, end: 30 });
    store.getState().selectClip(1);
    store.getState().setTrim({ start: 5, end: 25 });
    store.getState().seek(15);
    store.getState().openFrame();
    expect(store.getState().frame?.atSec).toBe(30);
    expect(deps.grabFrame).toHaveBeenCalledWith(
      expect.objectContaining({ file: expect.objectContaining({ name: "a.mp4" }), moreClips: [expect.objectContaining({ file: expect.objectContaining({ name: "b.mp4" }) })] }),
      30,
      "jpeg",
      expect.anything()
    );

    // At 2× speed the same frame plays at half the time; clip 1 still comes first.
    store.getState().closeFrame();
    store.getState().updateRecipe({ speed: 2 });
    store.getState().openFrame();
    expect(store.getState().frame?.atSec).toBe(15);
  });

  test.each([
    { speed: 1, reverse: false, loop: 1 },
    { speed: 1.5, reverse: false, loop: 1 },
    { speed: 2, reverse: false, loop: 1 },
    { speed: 1, reverse: true, loop: 1 },
    { speed: 1.5, reverse: true, loop: 1 },
    { speed: 2, reverse: true, loop: 1 },
    { speed: 1, reverse: false, loop: 2 },
    { speed: 1.5, reverse: true, loop: 2 },
  ])("Save frame at either edge of a clip grabs that clip's own frame (speed $speed, reverse $reverse, loop $loop)", async (edit) => {
    const { store, deps } = await merged(["b.mp4"]);
    // Clip 1 ends off the 30 fps grid, so the cut between the clips falls between two output frames.
    const trims = [
      { start: 0, end: 10.01 },
      { start: 5, end: 25 },
    ];
    store.getState().setTrim(trims[0]);
    store.getState().selectClip(1);
    store.getState().setTrim(trims[1]);
    store.getState().updateRecipe(edit);
    const infos = [INFO, INFOS["b.mp4"]];

    for (const clip of [0, 1]) {
      for (const edge of [trims[clip].start, trims[clip].end]) {
        store.getState().selectClip(clip);
        store.getState().seek(edge);
        store.getState().openFrame();
        const asked = store.getState().frame?.atSec;
        expect(asked, `clip ${clip + 1} at ${edge}`).toBeTypeOf("number");
        const recipe = vi.mocked(deps.grabFrame).mock.lastCall![0];
        const shown = outputToClipTime(recipe, infos, asked!);
        expect(shown.clip, `clip ${clip + 1} at ${edge}`).toBe(clip);
        // The frame next to the playhead, in the first play.
        expect(Math.abs(shown.sec - edge), `clip ${clip + 1} at ${edge}`).toBeLessThanOrEqual(edit.speed / 30 + 1e-3);
        expect(asked!, `clip ${clip + 1} at ${edge}`).toBeLessThan(shown.totalSec / edit.loop);
        store.getState().closeFrame();
      }
    }
  });

  test("Save frame waits until every clip has been read", async () => {
    const probing = deferred<VideoInfo>();
    const { store, deps } = await merged([], {});
    vi.mocked(deps.probe).mockImplementationOnce(() => probing.promise);
    const adding = store.getState().addClips([file("b.mp4")]);
    store.getState().openFrame();
    expect(store.getState().frame).toBeNull();
    probing.resolve(INFOS["b.mp4"]);
    await adding;
    store.getState().openFrame();
    expect(store.getState().frame).not.toBeNull();
  });
});
