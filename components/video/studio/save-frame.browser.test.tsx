import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BASE_RECIPE } from "@/lib/video/recipe";
import { useVideoStore, type ClipState, type ExportState, type FrameState } from "@/store/useVideoStore";
import { SaveFrameButton, SaveFrameDialog } from "./save-frame";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

async function render(el: ReactElement) {
  await act(async () => root.render(el));
}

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

const running: Extract<ExportState, { kind: "running" }> = {
  kind: "running",
  statusText: "Encoding with the fast engine — pass 1",
  progress: 0.5,
  attempt: 1,
  startedAt: 0,
  passStartedAt: 0,
  confirm: null,
};
const photo = new Blob([new Uint8Array(200_000)], { type: "image/jpeg" });
const doneJob: FrameState["job"] = {
  kind: "done",
  file: { blob: photo, fileName: "clip-zimonza-frame.jpg", url: "blob:frame", durationSec: null },
  width: 1280,
  height: 720,
};

/** A ready clip, Save frame as given, and fake frame actions (the real ones would load the engines). */
function setup(frame: FrameState | null, exportState: ExportState = { kind: "idle" }, clips: ClipState[] = []) {
  const actions = { openFrame: vi.fn(), setFrameFormat: vi.fn(), closeFrame: vi.fn(), answerFallback: vi.fn() };
  const file = new File([new Uint8Array(10)], "clip.mp4", { type: "video/mp4" });
  useVideoStore.setState({
    load: { kind: "ready", file, info: INFO, previewUrl: null, proxy: false },
    quality: { enabled: false, mode: "original", status: "idle", url: null, estimatedBytes: null },
    exportState,
    frame,
    clips,
    activeClip: 0,
    recipe: { ...BASE_RECIPE, moreClips: clips.map((c) => ({ file: c.file, trim: null, crop: null })) },
    ...actions,
  });
  return actions;
}

const button = (name: string) =>
  Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
const dialog = () => document.querySelector('[role="dialog"][aria-label="Save frame"]') as HTMLElement | null;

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

describe("SaveFrameButton", () => {
  test("Save frame opens the dialog on the frame under the playhead", async () => {
    const { openFrame } = setup(null);
    await render(createElement(SaveFrameButton));
    const b = button("Save frame")!;
    expect(b.querySelector("svg")).not.toBeNull();
    await act(async () => b.click());
    expect(openFrame).toHaveBeenCalledTimes(1);
  });

  test("it waits, and says why, while a clip of a merge is still being read or can't be read", async () => {
    const reading: ClipState = {
      id: 2,
      file: new File([new Uint8Array(10)], "b.mp4", { type: "video/mp4" }),
      info: null,
      status: "probing",
      proxyUrl: null,
      proxy: false,
      error: null,
    };
    setup(null, { kind: "idle" }, [reading]);
    await render(createElement(SaveFrameButton));
    expect(button("Save frame")!.disabled).toBe(true);
    expect(button("Save frame")!.title).toBe("Reading clip 2…");

    act(() => useVideoStore.setState({ clips: [{ ...reading, status: "error", error: "Unsupported" }] }));
    expect(button("Save frame")!.disabled).toBe(true);
    expect(button("Save frame")!.title).toBe("Clip 2 can't be read. Remove it to export.");
  });

  test("ready, its title is its name", async () => {
    setup(null);
    await render(createElement(SaveFrameButton));
    expect(button("Save frame")!.disabled).toBe(false);
    expect(button("Save frame")!.title).toBe("Save frame");
  });

  test("it waits while an export runs", async () => {
    setup(null, running);
    await render(createElement(SaveFrameButton));
    expect(button("Save frame")!.disabled).toBe(true);
  });
});

describe("SaveFrameDialog", () => {
  test("closed: nothing", async () => {
    setup(null);
    await render(createElement(SaveFrameDialog, { onEditInPhotoTools: vi.fn() }));
    expect(dialog()).toBeNull();
  });

  test("while grabbing: JPG | PNG, the progress, and Download and Edit in photo tools wait", async () => {
    setup({ atSec: 2, format: "jpeg", job: running });
    await render(createElement(SaveFrameDialog, { onEditInPhotoTools: vi.fn() }));
    expect(dialog()?.getAttribute("aria-modal")).toBe("true");
    expect(button("JPG")!.getAttribute("aria-pressed")).toBe("true");
    expect(button("PNG")!.getAttribute("aria-pressed")).toBe("false");
    expect(dialog()!.querySelector('[role="status"]')?.textContent).toBe("Encoding with the fast engine — pass 1");
    expect(dialog()!.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("50");
    expect(button("Download")!.disabled).toBe(true);
    expect(button("Edit in photo tools")!.disabled).toBe(true);
    expect(dialog()!.textContent).toContain("Frame at 0:02.0");
  });

  test("done: the photo, its size, a Download link and PNG grabs again", async () => {
    const { setFrameFormat } = setup({ atSec: 2, format: "jpeg", job: doneJob });
    await render(createElement(SaveFrameDialog, { onEditInPhotoTools: vi.fn() }));
    const img = dialog()!.querySelector("img")!;
    expect([img.getAttribute("src"), img.getAttribute("alt")]).toEqual(["blob:frame", "Frame preview"]);
    expect(dialog()!.textContent).toContain("1280×720 · 0.20 MB");
    const link = dialog()!.querySelector("a[download]") as HTMLAnchorElement;
    expect([link.getAttribute("download"), link.getAttribute("href"), link.textContent?.trim()]).toEqual([
      "clip-zimonza-frame.jpg",
      "blob:frame",
      "Download",
    ]);
    await act(async () => button("PNG")!.click());
    expect(setFrameFormat).toHaveBeenCalledWith("png");
  });

  test("Edit in photo tools hands the photo over as a file and closes the dialog", async () => {
    const { closeFrame } = setup({ atSec: 2, format: "jpeg", job: doneJob });
    const onEditInPhotoTools = vi.fn();
    await render(createElement(SaveFrameDialog, { onEditInPhotoTools }));
    await act(async () => button("Edit in photo tools")!.click());
    expect(onEditInPhotoTools).toHaveBeenCalledTimes(1);
    const handed = onEditInPhotoTools.mock.calls[0][0] as File;
    expect(handed).toBeInstanceOf(File);
    expect([handed.name, handed.type, handed.size]).toEqual(["clip-zimonza-frame.jpg", "image/jpeg", photo.size]);
    expect(closeFrame).toHaveBeenCalledTimes(1);
  });

  test("a failed grab says why; Try again grabs the same format again", async () => {
    const { setFrameFormat } = setup({ atSec: 2, format: "png", job: { kind: "error", message: "Something went wrong: boom", hint: "Try again." } });
    await render(createElement(SaveFrameDialog, { onEditInPhotoTools: vi.fn() }));
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toContain("Something went wrong: boom");
    await act(async () => button("Try again")!.click());
    expect(setFrameFormat).toHaveBeenCalledWith("png");
  });

  test("the slow-engine question shows over it and answers through the store", async () => {
    const { answerFallback } = setup({ atSec: 2, format: "jpeg", job: { ...running, confirm: { reason: "slow", estimatedSec: 90 } } });
    await render(createElement(SaveFrameDialog, { onEditInPhotoTools: vi.fn() }));
    const alert = document.querySelector('[role="alertdialog"]');
    expect(alert).not.toBeNull();
    await act(async () => (Array.from(alert!.querySelectorAll("button")).find((b) => b.textContent === "Cancel") as HTMLButtonElement).click());
    expect(answerFallback).toHaveBeenCalledWith("cancel");
  });

  test("it takes focus, keeps Tab inside, and Escape or Close closes it", async () => {
    const { closeFrame } = setup({ atSec: 2, format: "jpeg", job: doneJob });
    await render(createElement(SaveFrameDialog, { onEditInPhotoTools: vi.fn() }));
    const d = dialog()!;
    expect(d.contains(document.activeElement)).toBe(true);
    const focusables = Array.from(d.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]"));
    focusables[focusables.length - 1].focus();
    await act(async () => d.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })));
    expect(document.activeElement).toBe(focusables[0]);
    await act(async () => d.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(closeFrame).toHaveBeenCalledTimes(1);
    await act(async () => button("Close")!.click());
    expect(closeFrame).toHaveBeenCalledTimes(2);
  });
});
