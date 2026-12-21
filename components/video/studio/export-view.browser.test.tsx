import { act, createElement, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { FallbackQuestion } from "@/lib/video/export";
import { estimateGifBytes, GIF_OPTIONS } from "@/lib/video/outputs/gif";
import { MP3_BITRATES } from "@/lib/video/outputs/mp3";
import { PLATFORM_LIMITS } from "@/lib/video/presets";
import { BASE_RECIPE, EDIT_LIMITS, MB } from "@/lib/video/recipe";
import { formatTime } from "@/lib/video/timeline";
import { useVideoStore, type DoneState, type ExportState, type OutputFile } from "@/store/useVideoStore";
import { EstimateLine } from "./estimate-line";
import { ExportView } from "./export-view";
import { useExportGuards } from "./use-export-guards";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

async function render(el: ReactElement) {
  await act(async () => root.render(el));
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

function Guard({ running }: { running: boolean }) {
  useExportGuards(running);
  return null;
}

function stubWakeLock() {
  const sentinels: { released: boolean; release: ReturnType<typeof vi.fn> }[] = [];
  const request = vi.fn(async () => {
    const s = {
      released: false,
      release: vi.fn(async () => {
        s.released = true;
      }),
    };
    sentinels.push(s);
    return s;
  });
  Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
  return { request, sentinels };
}

describe("useExportGuards", () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, "wakeLock");
  });

  test("holds a wake lock and the leave warning only while running, and re-acquires when the tab returns", async () => {
    const { request, sentinels } = stubWakeLock();
    await render(createElement(Guard, { running: false }));
    expect(request).not.toHaveBeenCalled();
    const idle = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(idle);
    expect(idle.defaultPrevented).toBe(false);

    await render(createElement(Guard, { running: true }));
    expect(request).toHaveBeenCalledTimes(1);
    const warn = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(warn);
    expect(warn.defaultPrevented).toBe(true);

    // The browser drops the lock when the tab hides; coming back gets it again.
    sentinels[0].released = true;
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(request).toHaveBeenCalledTimes(2);

    await render(createElement(Guard, { running: false }));
    expect(sentinels[1].release).toHaveBeenCalled();
    const after = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  test("the tab returning while the lock is still being asked for asks only once, so no lock is left behind", async () => {
    const sentinel = {
      released: false,
      release: vi.fn(async () => {
        sentinel.released = true;
      }),
    };
    let grant!: (s: typeof sentinel) => void;
    const request = vi.fn(() => new Promise<typeof sentinel>((r) => (grant = r)));
    Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
    await render(createElement(Guard, { running: true }));
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => grant(sentinel));
    await render(createElement(Guard, { running: false }));
    expect(sentinel.release).toHaveBeenCalled();
  });

  test("releases on unmount, and works where wake lock is missing or throws", async () => {
    const { sentinels } = stubWakeLock();
    await render(createElement(Guard, { running: true }));
    await act(async () => root.unmount());
    expect(sentinels[0].release).toHaveBeenCalled();
    root = createRoot(host);

    Object.defineProperty(navigator, "wakeLock", {
      value: { request: vi.fn().mockRejectedValue(new Error("denied")) },
      configurable: true,
    });
    await render(createElement(Guard, { running: true }));
    Reflect.deleteProperty(navigator, "wakeLock");
    await render(createElement(Guard, { running: false }));
    await render(createElement(Guard, { running: true }));
  });
});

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

/** The export view over a ready clip with a fresh recipe; no quality samples (they would load the engines). */
function showExport(exportState: ExportState, actions: Partial<ReturnType<typeof useVideoStore.getState>> = {}) {
  const file = new File([new Uint8Array(1000)], "clip.mp4", { type: "video/mp4" });
  useVideoStore.setState({
    load: { kind: "ready", file, info: INFO, previewUrl: null, proxy: false },
    recipe: { ...BASE_RECIPE },
    output: { format: "video", gifFps: GIF_OPTIONS.defaultFps, gifWidth: GIF_OPTIONS.defaultWidth, mp3Kbps: Math.max(...MP3_BITRATES) },
    quality: { enabled: false, mode: "original", status: "idle", url: null, estimatedBytes: null },
    exportState,
    sizeDraftError: null,
    ...actions,
  });
}

/** A finished file of `bytes` bytes. */
const outFile = (fileName: string, url: string, bytes = 10, durationSec: number | null = INFO.durationSec): OutputFile => ({
  blob: new Blob([new Uint8Array(bytes)], { type: "video/mp4" }),
  fileName,
  url,
  durationSec,
});

/** A finished video export of `files` at `width`×`height`. */
const done = (files: OutputFile[], width = 2, height = 2): DoneState => ({
  kind: "done",
  format: "video",
  files,
  picture: { width, height },
  zipping: false,
  zipError: null,
});

const running = (confirm: FallbackQuestion | null): ExportState => ({
  kind: "running",
  statusText: "Encoding…",
  progress: 0.4,
  attempt: 1,
  startedAt: Date.now() - 5000,
  passStartedAt: Date.now() - 5000,
  confirm,
});

const button = (label: string) => Array.from(document.querySelectorAll("button")).find((b) => b.textContent === label) as HTMLButtonElement;

/** Type into a React text field the way a person does (the value setter React tracks, then an input event). */
function typeInto(input: HTMLInputElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Make the browser say it can (or can't) share files; `share` is what the share sheet does. */
function stubShare(canShare: boolean, share: () => Promise<void> = async () => {}) {
  const shareSpy = vi.fn(share);
  Object.defineProperty(navigator, "canShare", { value: () => canShare, configurable: true });
  Object.defineProperty(navigator, "share", { value: shareSpy, configurable: true });
  return shareSpy;
}
function unstubShare() {
  Reflect.deleteProperty(navigator, "canShare");
  Reflect.deleteProperty(navigator, "share");
}

describe("ExportView", () => {
  test("the slow-engine question: alertdialog copy, Continue says yes, Escape and Cancel say no", async () => {
    const answerFallback = vi.fn();
    showExport(running({ reason: "This browser can't encode H.264 at 3840×2160.", estimatedSec: 130 }), { answerFallback });
    await render(createElement(ExportView, { onClose: () => {} }));

    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain("Use the slower engine?");
    expect(dialog.textContent).toContain(
      "Your browser can't do this with the fast engine (it can't encode H.264 at 3840×2160). The backup engine will take at least about 3 min. Keep this tab open."
    );
    expect(document.activeElement && dialog.contains(document.activeElement)).toBe(true);

    await act(async () => button("Continue").click());
    expect(answerFallback).toHaveBeenLastCalledWith("continue");
    await act(async () => dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(answerFallback).toHaveBeenLastCalledWith("cancel");
    const cancels = dialog.querySelectorAll("button");
    await act(async () => Array.from(cancels).find((b) => b.textContent === "Cancel")!.click());
    expect(answerFallback).toHaveBeenCalledTimes(3);
  });

  test("WebM the fast engine can't make, MP4 it can: three choices, Export as MP4 first and focused, Escape cancels", async () => {
    const answerFallback = vi.fn();
    showExport(
      running({ reason: "This browser can't encode Opus audio for WebM.", estimatedSec: 130, mp4Instead: true }),
      { answerFallback }
    );
    await render(createElement(ExportView, { onClose: () => {} }));
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("Make WebM with the slower engine?");
    expect(dialog.textContent).toContain(
      "This browser can't make WebM quickly. MP4 plays almost everywhere WebM does and will be ready at normal speed. WebM on the backup engine will take at least about 3 min."
    );
    const buttons = Array.from(dialog.querySelectorAll("button"));
    expect(buttons.map((b) => b.textContent)).toEqual(["Export as MP4", "Make WebM anyway", "Cancel"]);
    expect(document.activeElement).toBe(buttons[0]);

    await act(async () => buttons[0].click());
    expect(answerFallback).toHaveBeenLastCalledWith("mp4");
    await act(async () => buttons[1].click());
    expect(answerFallback).toHaveBeenLastCalledWith("continue");
    await act(async () => buttons[2].click());
    expect(answerFallback).toHaveBeenLastCalledWith("cancel");
    answerFallback.mockClear();
    await act(async () => dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(answerFallback).toHaveBeenCalledWith("cancel");

    // Focus stays inside it: Tab from the last choice comes back to the first.
    buttons[2].focus();
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    await act(async () => void buttons[2].dispatchEvent(tab));
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(buttons[0]);
  });

  test("without the MP4 offer the question keeps its two choices", async () => {
    showExport(running({ reason: "The fast engine can't read this file type.", estimatedSec: 130 }));
    await render(createElement(ExportView, { onClose: () => {} }));
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("Use the slower engine?");
    expect(Array.from(dialog.querySelectorAll("button")).map((b) => b.textContent)).toEqual(["Cancel", "Continue"]);
  });

  test("the slow-engine question never shows an engine's own error text", async () => {
    showExport(running({ reason: "EncodingError: Encoder failure (0x80004005)", estimatedSec: 30 }));
    await render(createElement(ExportView, { onClose: () => {} }));
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("(it ran into a problem with this video)");
    expect(dialog.textContent).not.toContain("EncodingError");
  });

  test("done: result video, size line, Download link and Edit again", async () => {
    const closeResult = vi.fn();
    showExport(done([outFile("clip-zimonza.mp4", "blob:fake", 1_234_567)], 1280, 720), { closeResult });
    const onClose = vi.fn();
    await render(createElement(ExportView, { onClose }));
    expect(host.textContent).toContain("1.23 MB · 1280×720");
    const link = document.querySelector("a[download]") as HTMLAnchorElement;
    expect(link.getAttribute("download")).toBe("clip-zimonza.mp4");
    expect(link.getAttribute("href")).toBe("blob:fake");
    expect((document.querySelector("video") as HTMLVideoElement).controls).toBe(true);
    await act(async () => button("Edit again").click());
    expect(closeResult).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  test("done, muted: the No sound badge shows with the result too", async () => {
    showExport(done([outFile("clip-zimonza.mp4", "blob:fake")], 1280, 720));
    useVideoStore.setState((s) => ({ recipe: { ...s.recipe, muted: true } }));
    await render(createElement(ExportView, { onClose: () => {} }));
    expect(host.textContent).toContain("No sound");
    await act(async () => useVideoStore.setState((s) => ({ recipe: { ...s.recipe, muted: false } })));
    expect(host.textContent).not.toContain("No sound");
  });

  test("error: message, hint and Back to editor", async () => {
    const closeResult = vi.fn();
    showExport({ kind: "error", message: "Couldn't get the video under 2 MB.", hint: "Try a bigger target." }, { closeResult });
    const onClose = vi.fn();
    await render(createElement(ExportView, { onClose }));
    expect(host.textContent).toContain("Couldn't get the video under 2 MB.");
    expect(host.textContent).toContain("Try a bigger target.");
    await act(async () => button("Back to editor").click());
    expect(closeResult).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  describe("split into parts", () => {
    const STATUS = `WhatsApp Status (${PLATFORM_LIMITS.whatsappStatusSeconds} s)`;
    const field = () => document.querySelector<HTMLInputElement>('input[aria-label="Part length in seconds"]');
    const pressed = (label: string) => button(label).getAttribute("aria-pressed") === "true";
    const splitSec = () => useVideoStore.getState().recipe.splitSec;
    afterEach(unstubShare);

    test("Off, WhatsApp Status and Custom set the split; Custom takes seconds from the minimum up", async () => {
      showExport({ kind: "idle" });
      await render(createElement(ExportView, { onClose: () => {} }));
      expect(pressed("Off")).toBe(true);
      expect(field()).toBeNull();

      await act(async () => button(STATUS).click());
      expect(splitSec()).toBe(PLATFORM_LIMITS.whatsappStatusSeconds);
      expect(pressed(STATUS)).toBe(true);

      await act(async () => button("Custom").click());
      const custom = splitSec();
      expect(field()!.value).toBe(String(custom));
      // Under the minimum: refused, said why, and Start waits; the recipe keeps the last good length.
      await act(async () => typeInto(field()!, String(EDIT_LIMITS.minSplitSec - 1)));
      expect(host.textContent).toContain(`Parts must be at least ${EDIT_LIMITS.minSplitSec} seconds long.`);
      expect(button("Start export").disabled).toBe(true);
      expect(splitSec()).toBe(custom);
      await act(async () => typeInto(field()!, String(EDIT_LIMITS.minSplitSec)));
      expect(splitSec()).toBe(EDIT_LIMITS.minSplitSec);
      expect(button("Start export").disabled).toBe(false);
      expect(host.textContent).not.toContain("Parts must be at least");
      // A 6 s clip in parts of 5 s.
      expect(document.querySelector('[data-testid="export-estimate"]')!.textContent).toContain("· 2 parts");

      await act(async () => button("Off").click());
      expect(splitSec()).toBeNull();
      expect(field()).toBeNull();
      expect(document.querySelector('[data-testid="export-estimate"]')!.textContent).not.toContain("parts");
    });

    test("opens on the recipe's split; with a target size the line under it says each part is at or under the target", async () => {
      showExport({ kind: "idle" });
      useVideoStore.setState((s) => ({
        recipe: { ...s.recipe, size: { kind: "target", bytes: 2_000_000 }, splitSec: PLATFORM_LIMITS.whatsappStatusSeconds },
      }));
      await render(createElement(ExportView, { onClose: () => {} }));
      expect(pressed(STATUS)).toBe(true);
      expect(host.textContent).toContain("Each part is at or under the target.");
      await act(async () => button("Off").click());
      expect(host.textContent).not.toContain("Each part is at or under the target.");
      await act(async () => button("Custom").click());
      expect(host.textContent).toContain("Each part is at or under the target.");
      await act(async () => button("Best quality").click());
      expect(host.textContent).not.toContain("Each part is at or under the target.");
    });

    test("while a split exports, the part being made shows with the percent", async () => {
      showExport({ ...running(null), part: { index: 2, count: 3 } } as ExportState);
      await render(createElement(ExportView, { onClose: () => {} }));
      expect(host.textContent).toContain("Part 2 of 3 · 40%");
      const bar = document.querySelector('[role="progressbar"]') as HTMLElement;
      expect(bar.getAttribute("aria-valuetext")).toBe("Part 2 of 3, 40%");
    });

    test("the result lists each part with its size, length, Download and Share; Download all (ZIP) zips them", async () => {
      const share = stubShare(true);
      const downloadZip = vi.fn(async () => {});
      const files = [1, 2, 3].map((n) => outFile(`clip-zimonza-part${n}.mp4`, `blob:part${n}`, n * 1_000_000, n < 3 ? 5 : 2.5));
      showExport(done(files, 1280, 720), { downloadZip });
      await render(createElement(ExportView, { onClose: () => {} }));

      const items = Array.from(document.querySelectorAll('[aria-label="Parts"] li'));
      expect(items).toHaveLength(3);
      expect(items[0].textContent).toContain("clip-zimonza-part1.mp4");
      expect(items[0].textContent).toContain("1.00 MB · 0:05.0");
      expect(items[2].textContent).toContain("3.00 MB · 0:02.5");
      const links = items.map((li) => li.querySelector("a[download]") as HTMLAnchorElement);
      expect(links.map((a) => [a.getAttribute("download"), a.getAttribute("href"), a.getAttribute("aria-label")])).toEqual(
        files.map((f, i) => [f.fileName, f.url, `Download part ${i + 1}`])
      );
      expect(host.textContent).toContain("1280×720");

      await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Share part 2"]')!.click());
      expect(share).toHaveBeenCalledWith({ files: [expect.objectContaining({ name: "clip-zimonza-part2.mp4" })] });

      await act(async () => button("Download all (ZIP)").click());
      expect(downloadZip).toHaveBeenCalledTimes(1);
      await act(async () => useVideoStore.setState({ exportState: { ...done(files), zipping: true } }));
      expect(button("Making ZIP…").disabled).toBe(true);
      await act(async () => useVideoStore.setState({ exportState: { ...done(files), zipError: "Something went wrong: Out of memory" } }));
      expect(document.querySelector('[role="alert"]')!.textContent).toBe("Something went wrong: Out of memory");
    });

    test("no Share where the browser can't share the files", async () => {
      stubShare(false);
      showExport(done([outFile("a-zimonza-part1.mp4", "blob:1"), outFile("a-zimonza-part2.mp4", "blob:2")]));
      await render(createElement(ExportView, { onClose: () => {} }));
      expect(document.querySelectorAll('[aria-label="Parts"] li')).toHaveLength(2);
      expect(document.querySelector('button[aria-label^="Share"]')).toBeNull();
    });
  });

  describe("GIF and MP3", () => {
    const setOutput = (patch: Partial<ReturnType<typeof useVideoStore.getState>["output"]>) =>
      useVideoStore.setState((s) => ({ output: { ...s.output, ...patch } }));
    const pressed = (label: string) => button(label).getAttribute("aria-pressed") === "true";
    const text = (testId: string) => document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? null;
    const gifMb = (width: number, height: number, fps: number, durationSec = INFO.durationSec) =>
      (estimateGifBytes({ width, height, fps, durationSec }) / MB).toFixed(1);
    afterEach(unstubShare);

    test("the format row offers MP4, WebM, GIF and MP3; GIF and MP3 hide the size and the split", async () => {
      showExport({ kind: "idle" });
      await render(createElement(ExportView, { onClose: () => {} }));
      for (const label of ["MP4", "WebM", "GIF", "MP3"]) expect(button(label), label).toBeDefined();
      expect(pressed("MP4")).toBe(true);
      expect(host.textContent).toContain("Split into parts");

      await act(async () => button("GIF").click());
      expect(useVideoStore.getState().output.format).toBe("gif");
      expect([pressed("GIF"), pressed("MP4")]).toEqual([true, false]);
      expect(host.textContent).not.toContain("Split into parts");
      expect(button("Best quality")).toBeUndefined();
      expect(host.textContent).toContain("Frame rate");
      expect(host.textContent).toContain("Width");

      await act(async () => button("MP3").click());
      expect(useVideoStore.getState().output.format).toBe("mp3");
      expect(host.textContent).toContain("Quality");
      expect(host.textContent).not.toContain("Frame rate");
      expect(button("Target")).toBeUndefined();

      await act(async () => button("WebM").click());
      expect(useVideoStore.getState().output.format).toBe("video");
      expect(useVideoStore.getState().recipe.container).toBe("webm");
      expect(host.textContent).toContain("Split into parts");
    });

    test("GIF: Frame rate and Width set the output, and the estimate is the GIF's at its planned size", async () => {
      showExport({ kind: "idle" });
      setOutput({ format: "gif" });
      await render(createElement(ExportView, { onClose: () => {} }));
      // 1280×720 at the default width.
      const w = GIF_OPTIONS.defaultWidth;
      const h = (w * 720) / 1280;
      expect(text("export-resolution")).toBe(`${w}×${h}`);
      expect(text("export-estimate")).toBe(`≈ ${gifMb(w, h, GIF_OPTIONS.defaultFps)} MB`);

      const [fps] = GIF_OPTIONS.fps.filter((f) => f !== GIF_OPTIONS.defaultFps);
      const width = Math.max(...GIF_OPTIONS.widths);
      await act(async () => button(`${fps} fps`).click());
      await act(async () => button(`${width} px`).click());
      expect(useVideoStore.getState().output).toMatchObject({ gifFps: fps, gifWidth: width });
      expect(text("export-resolution")).toBe(`${width}×${(width * 720) / 1280}`);
      expect(text("export-estimate")).toBe(`≈ ${gifMb(width, (width * 720) / 1280, fps)} MB`);
      expect(host.textContent).not.toContain("This GIF will be large");
      expect(button("Start export").disabled).toBe(false);
    });

    test("a GIF over the warning size says about how big it will be and what to do", async () => {
      const long = { ...INFO, durationSec: 60 };
      showExport({ kind: "idle" });
      useVideoStore.setState((s) => ({ load: s.load.kind === "ready" ? { ...s.load, info: long } : s.load }));
      setOutput({ format: "gif" });
      await render(createElement(ExportView, { onClose: () => {} }));
      const w = GIF_OPTIONS.defaultWidth;
      const bytes = estimateGifBytes({ width: w, height: (w * 720) / 1280, fps: GIF_OPTIONS.defaultFps, durationSec: 60 });
      expect(bytes).toBeGreaterThan(GIF_OPTIONS.warnBytes);
      expect(host.textContent).toContain(
        `This GIF will be large (about ${Math.round(bytes / MB)} MB). Try a shorter trim or a smaller width.`
      );
      // A warning, not a block.
      expect(button("Start export").disabled).toBe(false);
    });

    test("MP3: Quality sets the bitrate; while muted it is disabled with the reason, and Start waits", async () => {
      showExport({ kind: "idle" });
      setOutput({ format: "mp3" });
      await render(createElement(ExportView, { onClose: () => {} }));
      const low = Math.min(...MP3_BITRATES);
      for (const kbps of MP3_BITRATES) expect(button(`${kbps} kbps`)).toBeDefined();
      await act(async () => button(`${low} kbps`).click());
      expect(useVideoStore.getState().output.mp3Kbps).toBe(low);
      expect(text("export-resolution")).toBeNull();
      expect(text("export-estimate")).toBe(`≈ ${((low * 1000 * INFO.durationSec) / 8 / MB).toFixed(1)} MB · ${formatTime(INFO.durationSec)}`);
      expect(button("Start export").disabled).toBe(false);

      await act(async () => useVideoStore.setState((s) => ({ recipe: { ...s.recipe, muted: true } })));
      expect(host.textContent).toContain("Turn the sound on to make an MP3.");
      // The whole Quality group is disabled (a disabled fieldset).
      for (const kbps of MP3_BITRATES) expect(button(`${kbps} kbps`).matches(":disabled"), `${kbps} kbps`).toBe(true);
      expect(button("Start export").disabled).toBe(true);
    });

    test("a GIF or MP3 names no passes, even when the video has a target size", async () => {
      showExport({ ...running(null), progress: 0.5, attempt: 1 } as ExportState);
      useVideoStore.setState((s) => ({ recipe: { ...s.recipe, size: { kind: "target", bytes: 2_000_000 } } }));
      setOutput({ format: "gif" });
      await render(createElement(ExportView, { onClose: () => {} }));
      expect(host.textContent).toContain("50%");
      expect(host.textContent).not.toContain("Pass 1 of up to");
    });

    test("the editor's estimate line follows the format: a GIF's size and picture, an MP3's size and length", async () => {
      showExport({ kind: "idle" });
      setOutput({ format: "gif" });
      await render(createElement(EstimateLine));
      const length = formatTime(INFO.durationSec);
      const w = GIF_OPTIONS.defaultWidth;
      expect(text("estimate")).toBe(`≈ ${gifMb(w, (w * 720) / 1280, GIF_OPTIONS.defaultFps)} MB · ${w}×${(w * 720) / 1280} · GIF · ${length}`);

      const kbps = Math.max(...MP3_BITRATES);
      await act(async () => setOutput({ format: "mp3", mp3Kbps: kbps }));
      expect(text("estimate")).toBe(`≈ ${((kbps * 1000 * INFO.durationSec) / 8 / MB).toFixed(1)} MB · MP3 · ${length}`);
      await act(async () => useVideoStore.setState((s) => ({ recipe: { ...s.recipe, muted: true } })));
      expect(text("estimate")).toBe("Turn the sound on to make an MP3.");
    });

    test("done GIF: the GIF itself, its size, Download and Share", async () => {
      stubShare(true);
      const gif = { ...outFile("clip-zimonza.gif", "blob:gif", 2_500_000, null), blob: new Blob([new Uint8Array(2_500_000)], { type: "image/gif" }) };
      showExport({ ...done([gif], 480, 270), format: "gif" });
      await render(createElement(ExportView, { onClose: () => {} }));
      expect(host.textContent).toContain("Your GIF is ready");
      const img = document.querySelector("img") as HTMLImageElement;
      expect([img.getAttribute("src"), img.getAttribute("alt")]).toEqual(["blob:gif", "GIF preview"]);
      expect(document.querySelector("video")).toBeNull();
      expect(host.textContent).toContain("2.50 MB · 480×270");
      const link = document.querySelector("a[download]") as HTMLAnchorElement;
      expect([link.getAttribute("download"), link.getAttribute("href")]).toEqual(["clip-zimonza.gif", "blob:gif"]);
      expect(button("Share")).toBeDefined();
    });

    test("done MP3: an audio player, its size, Download", async () => {
      const mp3 = outFile("clip-zimonza.mp3", "blob:mp3", 96_000, null);
      showExport({ ...done([mp3]), format: "mp3", picture: null });
      await render(createElement(ExportView, { onClose: () => {} }));
      expect(host.textContent).toContain("Your MP3 is ready");
      const audio = document.querySelector("audio") as HTMLAudioElement;
      expect([audio.getAttribute("src"), audio.controls]).toEqual(["blob:mp3", true]);
      expect(document.querySelector("video")).toBeNull();
      expect(document.querySelector("img")).toBeNull();
      expect(host.textContent).toContain("0.10 MB");
      expect(host.textContent).not.toContain("×");
      expect((document.querySelector("a[download]") as HTMLAnchorElement).getAttribute("download")).toBe("clip-zimonza.mp3");
    });
  });

  describe("Share", () => {
    afterEach(unstubShare);

    test("one file: Share opens the share sheet; a cancelled share shows nothing, a failed one says so", async () => {
      const share = stubShare(true, async () => {
        throw new DOMException("Share canceled", "AbortError");
      });
      showExport(done([outFile("clip-zimonza.mp4", "blob:one")]));
      await render(createElement(ExportView, { onClose: () => {} }));
      expect(document.querySelector('[aria-label="Parts"]')).toBeNull();
      await act(async () => button("Share").click());
      expect(share).toHaveBeenCalledWith({ files: [expect.objectContaining({ name: "clip-zimonza.mp4" })] });
      expect(document.querySelector('[role="alert"]')).toBeNull();

      share.mockRejectedValueOnce(new Error("Permission denied"));
      await act(async () => button("Share").click());
      expect(document.querySelector('[role="alert"]')!.textContent).toBe("Couldn't share this file. Use Download instead.");
    });

    test("one file: no Share where the browser can't share it", async () => {
      stubShare(false);
      showExport(done([outFile("clip-zimonza.mp4", "blob:one")]));
      await render(createElement(ExportView, { onClose: () => {} }));
      expect(document.querySelector("a[download]")).not.toBeNull();
      expect(Array.from(document.querySelectorAll("button")).some((b) => b.textContent === "Share")).toBe(false);
    });
  });

  describe("progress", () => {
    const bar = () => document.querySelector('[role="progressbar"]') as HTMLElement;
    const withSize = (size: ReturnType<typeof useVideoStore.getState>["recipe"]["size"]) =>
      useVideoStore.setState((s) => ({ recipe: { ...s.recipe, size } }));
    // Runs before the outer afterEach unmounts the view, so the update goes through act().
    afterEach(async () => act(async () => withSize({ kind: "quality", level: "balanced" })));

    test("a finished pass of a target-size export never shows 100%; the next pass says why it runs", async () => {
      showExport({ ...running(null), progress: 1, attempt: 1 } as ExportState);
      withSize({ kind: "target", bytes: 2_000_000 });
      await render(createElement(ExportView, { onClose: () => {} }));
      expect(bar().getAttribute("aria-valuenow")).toBe("99");
      expect(host.textContent).toContain("99%");
      expect(host.textContent).not.toContain("100%");
      expect(host.textContent).toContain("Pass 1 of up to 4");

      await act(async () =>
        useVideoStore.setState({ exportState: { ...running(null), progress: 0.3, attempt: 2 } as ExportState })
      );
      expect(bar().getAttribute("aria-valuenow")).toBe("30");
      expect(host.textContent).toContain("Pass 2 of up to 4 — adjusting size");
      expect(bar().getAttribute("aria-valuetext")).toBe("Pass 2 of up to 4 — adjusting size, 30%");
    });

    test("time left: elapsed stays, the pass's own guess joins it once it means something", async () => {
      const t0 = Date.now();
      showExport({ ...running(null), progress: 0.5, attempt: 1, startedAt: t0 - 30_000, passStartedAt: t0 - 10_000 } as ExportState);
      await render(createElement(ExportView, { onClose: () => {} }));
      expect(host.textContent).toContain("Elapsed 0:30");
      expect(host.textContent).toMatch(/About 1\d s left(?! in this pass)/);

      // Too early in a pass (under 5% or 2 s): no guess at all.
      await act(async () =>
        useVideoStore.setState({ exportState: { ...running(null), progress: 0.04, passStartedAt: Date.now() - 10_000 } as ExportState })
      );
      expect(host.textContent).not.toContain("left");
      await act(async () =>
        useVideoStore.setState({ exportState: { ...running(null), progress: 0.5, passStartedAt: Date.now() - 1000 } as ExportState })
      );
      expect(host.textContent).not.toContain("left");

      // A target size may run more passes, so the guess is for this one.
      await act(async () => withSize({ kind: "target", bytes: 2_000_000 }));
      await act(async () =>
        useVideoStore.setState({
          exportState: { ...running(null), progress: 0.1, attempt: 2, passStartedAt: Date.now() - 10_000 } as ExportState,
        })
      );
      expect(host.textContent).toContain("About 2 min left in this pass");
    });

    test("a one-pass export shows only the percent", async () => {
      showExport({ ...running(null), progress: 1, attempt: 1 } as ExportState);
      await render(createElement(ExportView, { onClose: () => {} }));
      expect(bar().getAttribute("aria-valuenow")).toBe("99");
      expect(host.textContent).not.toContain("Pass ");
    });
  });

  test("Start export is disabled while a size typed in the Size panel is invalid", async () => {
    showExport({ kind: "idle" }, { sizeDraftError: "That output size is too small." });
    await render(createElement(ExportView, { onClose: () => {} }));
    expect(button("Start export").disabled).toBe(true);
    expect(host.textContent).toContain("That output size is too small.");
  });

  describe("focus and keyboard", () => {
    const panel = () => document.querySelector('[role="dialog"]') as HTMLElement;
    const inside = () => panel().contains(document.activeElement) && document.activeElement !== document.body;
    const press = (key: string, init: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      (document.activeElement ?? document.body).dispatchEvent(e);
      return e;
    };

    test("focus stays inside the dialog after each step change", async () => {
      showExport({ kind: "idle" });
      await render(createElement(ExportView, { onClose: () => {} }));
      expect(inside()).toBe(true);
      const start = button("Start export");
      start.focus();
      await act(async () => useVideoStore.setState({ exportState: running(null) }));
      expect(inside()).toBe(true);
      await act(async () =>
        useVideoStore.setState({ exportState: { kind: "error", message: "Nope." } })
      );
      expect(inside()).toBe(true);
      button("Back to editor").focus();
      await act(async () => useVideoStore.setState({ exportState: { kind: "idle" } }));
      expect(inside()).toBe(true);
    });

    test("Tab and Shift+Tab cycle within the dialog", async () => {
      showExport({ kind: "idle" });
      await render(createElement(ExportView, { onClose: () => {} }));
      const items = Array.from(
        panel().querySelectorAll<HTMLElement>("button:not([disabled]), a[href], input, select, textarea")
      );
      const first = items[0];
      const last = items[items.length - 1];
      last.focus();
      let e!: KeyboardEvent;
      await act(async () => {
        e = press("Tab");
      });
      expect(e.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(first);
      await act(async () => {
        e = press("Tab", { shiftKey: true });
      });
      expect(e.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(last);
    });

    test("Escape closes on idle, done and error (the last two via closeResult) and does nothing while running", async () => {
      const closeResult = vi.fn();
      const onClose = vi.fn();
      showExport({ kind: "idle" }, { closeResult });
      await render(createElement(ExportView, { onClose }));

      await act(async () => void press("Escape"));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(closeResult).not.toHaveBeenCalled();

      await act(async () => useVideoStore.setState({ exportState: running(null) }));
      await act(async () => void press("Escape"));
      expect(onClose).toHaveBeenCalledTimes(1);

      await act(async () => useVideoStore.setState({ exportState: done([outFile("a.mp4", "blob:x")]) }));
      await act(async () => void press("Escape"));
      expect(closeResult).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(2);

      await act(async () => useVideoStore.setState({ exportState: { kind: "error", message: "No." } }));
      await act(async () => void press("Escape"));
      expect(closeResult).toHaveBeenCalledTimes(2);
      expect(onClose).toHaveBeenCalledTimes(3);
    });

    test("Escape in the slow-engine question only answers it; Tab stays inside it", async () => {
      const answerFallback = vi.fn();
      const onClose = vi.fn();
      showExport(running({ reason: "x", estimatedSec: 10 }), { answerFallback });
      await render(createElement(ExportView, { onClose }));
      const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
      const buttons = Array.from(dialog.querySelectorAll("button"));
      buttons[buttons.length - 1].focus();
      let e!: KeyboardEvent;
      await act(async () => {
        e = press("Tab");
      });
      expect(document.activeElement).toBe(buttons[0]);
      await act(async () => void press("Escape"));
      expect(answerFallback).toHaveBeenCalledWith("cancel");
      expect(onClose).not.toHaveBeenCalled();
      expect(e.defaultPrevented).toBe(true);
    });
  });

  describe("focus returns to the Export button on close", () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return createElement(
        "div",
        null,
        createElement("button", { id: "export-trigger", onClick: () => setOpen(true) }, "Export"),
        open ? createElement(ExportView, { onClose: () => setOpen(false) }) : null
      );
    }
    const doneState = (): ExportState => done([outFile("a.mp4", "blob:x")]);
    const trigger = () => document.getElementById("export-trigger") as HTMLButtonElement;
    const escape = () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));

    async function open(state: ExportState) {
      showExport(state, { closeResult: vi.fn() });
      await render(createElement(Harness));
      trigger().focus();
      await act(async () => trigger().click());
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    }
    const closed = () => {
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(document.activeElement).toBe(trigger());
    };

    test("from settings: Close button and Escape", async () => {
      await open({ kind: "idle" });
      await act(async () => button("Close").click());
      closed();
      await act(async () => trigger().click());
      await act(async () => void escape());
      closed();
    });

    test("from the result: Edit again and Escape", async () => {
      await open(doneState());
      await act(async () => button("Edit again").click());
      closed();
      await act(async () => trigger().click());
      await act(async () => void escape());
      closed();
    });

    test("from the error: Back to editor", async () => {
      await open({ kind: "error", message: "No." });
      await act(async () => button("Back to editor").click());
      closed();
    });
  });
});
