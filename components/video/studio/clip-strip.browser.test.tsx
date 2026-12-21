import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { VideoInfo } from "@/lib/video/engines/types";
import { BASE_RECIPE, EDIT_LIMITS } from "@/lib/video/recipe";
import { useVideoStore, type ClipState } from "@/store/useVideoStore";
import { CLIPS_HINT, REMOVE_REPEAT_MS } from "./clip-strip";
import { Timeline } from "./timeline";
import { VideoStudio } from "./video-studio";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** No thumbnails (the files are fake), so nothing is decoded. */
const info = (durationSec: number): VideoInfo => ({
  durationSec,
  startSec: 0,
  width: 1280,
  height: 720,
  rotation: 0,
  videoCodec: "avc1",
  audioCodec: "mp4a",
  hasAudio: true,
  readableByMediabunny: false,
});
const fileNamed = (name: string) => new File([new Uint8Array(10)], name, { type: "video/mp4" });

/** The few layout rules the strip's widths and drag rely on (the tests run without the app's stylesheet). */
const LAYOUT = `
  .flex { display: flex; } .flex-col { flex-direction: column; } .flex-1 { flex: 1 1 0%; } .min-w-0 { min-width: 0; } .shrink-0 { flex-shrink: 0; }
  .basis-0 { flex-basis: 0; } .min-w-16 { min-width: 4rem; } .w-full { width: 100%; } .relative { position: relative; }
  .absolute { position: absolute; } .gap-1 { gap: 0.25rem; } .overflow-x-auto { overflow-x: auto; } .hidden { display: none; }
  ol { margin: 0; padding: 0; list-style: none; }
`;
let style: HTMLStyleElement;

let host: HTMLDivElement;
let root: Root;

/** Clip 1 (`a.mp4`, 8 s) plus `more`, all with no trim. */
async function show(more: Partial<ClipState>[]) {
  const first = fileNamed("a.mp4");
  const clips: ClipState[] = more.map((c, i) => ({
    id: i + 2,
    file: fileNamed(`${String.fromCharCode(98 + i)}.mp4`),
    info: info(4),
    status: "ready",
    proxyUrl: null,
    proxy: false,
    error: null,
    ...c,
  }));
  useVideoStore.setState((s) => ({
    load: { kind: "ready", file: first, info: info(8), previewUrl: null, proxy: false },
    firstClipId: 1,
    clips,
    activeClip: 0,
    recipe: { ...BASE_RECIPE, moreClips: clips.map((c) => ({ file: c.file, trim: null, crop: null })) },
    quality: { ...s.quality, enabled: false },
  }));
  await act(async () => root.render(createElement(Timeline)));
}

const strip = () => host.querySelector('ol[aria-label="Clips"]') as HTMLOListElement;
const blocks = () => Array.from(strip().querySelectorAll<HTMLButtonElement>("li > button"));
const names = () => blocks().map((b) => b.getAttribute("aria-label"));
/** The file names of the blocks, in play order. */
const fileOrder = () => names().map((n) => n?.split(": ")[1].split(",")[0]);
const button = (label: string) => host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
const click = (el: HTMLElement) => act(async () => el.click());

beforeEach(() => {
  style = document.createElement("style");
  style.textContent = LAYOUT;
  document.head.append(style);
  host = document.createElement("div");
  host.style.width = "900px";
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  style.remove();
});

describe("one clip", () => {
  test("the track and an Add clip button that picks several videos; no strip or hint", async () => {
    await show([]);
    expect(host.querySelector('[data-testid="timeline-track"]')).not.toBeNull();
    expect(host.querySelector('ol[aria-label="Clips"]')).toBeNull();
    expect(host.textContent).not.toContain(CLIPS_HINT);
    expect(button("Add clip").disabled).toBe(false);
    const input = host.querySelector("input[type=file]") as HTMLInputElement;
    expect(input.multiple).toBe(true);
    expect(input.accept).toContain("video/*");
  });
});

describe("more clips", () => {
  test("a block per clip in play order, as wide as its length, with the hint", async () => {
    await show([{}, { info: null, status: "probing" }]);
    expect(names()).toEqual([
      "Clip 1 of 3: a.mp4, 0:08.0",
      "Clip 2 of 3: b.mp4, 0:04.0",
      "Clip 3 of 3: c.mp4, being read",
    ]);
    expect(host.textContent).toContain(CLIPS_HINT);
    const [a, b] = blocks().map((el) => el.getBoundingClientRect().width);
    expect(a / b).toBeGreaterThan(1.6);
    // Clip 1 is active: its track shows; it can't move left.
    expect(blocks()[0].getAttribute("aria-pressed")).toBe("true");
    expect(button("Move left").disabled).toBe(true);
    expect(button("Move right").disabled).toBe(false);
  });

  test("tapping a block makes it active; Move left moves it with its trim, and the selection follows", async () => {
    await show([{}]);
    await act(async () => useVideoStore.getState().selectClip(1));
    await act(async () => useVideoStore.getState().setTrim({ start: 1, end: 3 }));
    await click(blocks()[0]);
    expect(useVideoStore.getState().activeClip).toBe(0);
    await click(blocks()[1]);
    expect(useVideoStore.getState().activeClip).toBe(1);
    expect(blocks()[1].getAttribute("aria-pressed")).toBe("true");
    expect(names()[1]).toBe("Clip 2 of 2: b.mp4, 0:02.0");

    await click(button("Move left"));
    expect(names()).toEqual(["Clip 1 of 2: b.mp4, 0:02.0", "Clip 2 of 2: a.mp4, 0:08.0"]);
    expect(useVideoStore.getState().activeClip).toBe(0);
    expect(useVideoStore.getState().recipe.trim).toEqual({ start: 1, end: 3 });
  });

  test("Remove clip removes the active clip; a clip still being read can't become clip 1", async () => {
    await show([{ info: null, status: "probing" }, {}]);
    // Removing clip 1 would make the unread clip 2 the first.
    expect(button("Remove clip").disabled).toBe(true);
    await click(blocks()[2]);
    await click(button("Remove clip"));
    expect(names()).toEqual(["Clip 1 of 2: a.mp4, 0:08.0", "Clip 2 of 2: b.mp4, being read"]);
    await click(blocks()[1]);
    expect(button("Move left").disabled).toBe(true);
    expect(host.textContent).toContain("Reading clip 2…");
    expect(host.querySelector('[data-testid="timeline-track"]')).toBeNull();
  });

  test("an unreadable clip says why and can be removed", async () => {
    await show([{ info: null, status: "error", error: "That file isn't a video." }]);
    expect(names()[1]).toBe("Clip 2 of 2: b.mp4, can't be read");
    await click(blocks()[1]);
    expect(host.textContent).toContain("Clip 2 can't be used: That file isn't a video. Remove it to export.");
    await click(button("Remove clip"));
    expect(host.querySelector('ol[aria-label="Clips"]')).toBeNull();
  });

  test("two quick presses on Remove clip remove one clip; a later press removes the next", async () => {
    await show([{}, {}, {}]);
    const remove = button("Remove clip");
    remove.focus();
    // A double tap (or a held Enter): the next clip is active by the second press, and must survive it.
    await click(remove);
    await click(remove);
    expect(fileOrder()).toEqual(["b.mp4", "c.mp4", "d.mp4"]);
    // The button stays enabled and focused, so a keyboard user can go on.
    expect(button("Remove clip").disabled).toBe(false);
    expect(document.activeElement).toBe(button("Remove clip"));

    await act(() => new Promise<void>((done) => setTimeout(done, REMOVE_REPEAT_MS + 50)));
    await click(button("Remove clip"));
    expect(fileOrder()).toEqual(["c.mp4", "d.mp4"]);
  });

  test("Add clip is disabled at the limit", async () => {
    await show(Array.from({ length: EDIT_LIMITS.maxClips - 1 }, () => ({})));
    expect(blocks()).toHaveLength(EDIT_LIMITS.maxClips);
    expect(button("Add clip").disabled).toBe(true);
  });

  test("the active block scrolls into view in the strip", async () => {
    host.style.width = "500px";
    await show(Array.from({ length: EDIT_LIMITS.maxClips - 1 }, () => ({})));
    expect(strip().scrollWidth).toBeGreaterThan(strip().clientWidth);
    await act(async () => useVideoStore.getState().selectClip(EDIT_LIMITS.maxClips - 1));
    const last = blocks()[EDIT_LIMITS.maxClips - 1].getBoundingClientRect();
    expect(last.right).toBeLessThanOrEqual(strip().getBoundingClientRect().right + 0.5);
    await act(async () => useVideoStore.getState().selectClip(0));
    expect(strip().scrollLeft).toBe(0);
  });
});

describe("dragging a block (mouse or pen)", () => {
  /** Synthetic pointers can't be captured; everything else about the drag is the same. */
  let capture: typeof HTMLElement.prototype.setPointerCapture;
  beforeEach(() => {
    capture = HTMLElement.prototype.setPointerCapture;
    HTMLElement.prototype.setPointerCapture = () => {};
  });
  afterEach(() => {
    HTMLElement.prototype.setPointerCapture = capture;
  });

  const dropLine = () => host.querySelector('[data-testid="clip-drop-line"]');
  /** A pointer event on `el` at `x` (mid-height of the first block); `buttons` 1 while the button is down. */
  const fire = (el: Element, type: string, x: number, buttons: number) =>
    act(async () => {
      const r = blocks()[0].getBoundingClientRect();
      el.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: "mouse", clientX: x, clientY: r.top + r.height / 2, button: 0, buttons })
      );
    });
  /** Press the first block and drag it over the right end of the last one. */
  async function dragFirstToEnd() {
    const [first] = blocks();
    const from = first.getBoundingClientRect();
    const to = blocks()[blocks().length - 1].getBoundingClientRect();
    await fire(first, "pointerdown", from.left + 10, 1);
    await fire(first, "pointermove", from.left + 12, 1);
    expect(dropLine()).toBeNull();
    await fire(first, "pointermove", to.right - 2, 1);
    expect(dropLine()).not.toBeNull();
    return { first, x: to.right - 2 };
  }

  test("shows where the block will land and moves it there on release", async () => {
    await show([{}, {}]);
    const { first, x } = await dragFirstToEnd();
    await fire(first, "pointerup", x, 0);
    await click(first);
    expect(dropLine()).toBeNull();
    expect(fileOrder()).toEqual(["b.mp4", "c.mp4", "a.mp4"]);
    // The moved clip is the active one (the click after the drop isn't a tap on another clip).
    expect(useVideoStore.getState().activeClip).toBe(2);
  });

  test("Escape cancels a drag: nothing moves, and the release isn't a tap", async () => {
    await show([{}, {}]);
    await click(blocks()[1]);
    const { first, x } = await dragFirstToEnd();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(dropLine()).toBeNull();
    expect(first.className).not.toContain("opacity-50");
    await fire(first, "pointermove", x - 20, 1);
    expect(dropLine()).toBeNull();
    await fire(first, "pointerup", x, 0);
    await click(first);
    expect(fileOrder()).toEqual(["a.mp4", "b.mp4", "c.mp4"]);
    expect(useVideoStore.getState().activeClip).toBe(1);
  });

  test("losing the pointer mid-drag ends it without a move", async () => {
    await show([{}, {}]);
    const { first, x } = await dragFirstToEnd();
    await fire(first, "lostpointercapture", x, 1);
    expect(dropLine()).toBeNull();
    await fire(first, "pointerup", x, 0);
    expect(fileOrder()).toEqual(["a.mp4", "b.mp4", "c.mp4"]);
  });

  test("a press released off the strip leaves no drag behind: a later hover with no button down does nothing", async () => {
    await show([{}, {}]);
    const [first] = blocks();
    const from = first.getBoundingClientRect();
    const to = blocks()[2].getBoundingClientRect();
    await fire(first, "pointerdown", from.left + 10, 1);
    // The release happens elsewhere (no pointerup on the block); then the mouse just passes over.
    await fire(document.body, "pointerup", from.left + 10, 0);
    await fire(first, "pointermove", to.right - 2, 0);
    expect(dropLine()).toBeNull();
    expect(first.className).not.toContain("opacity-50");
    // A real press and drag afterwards works as usual.
    const { x } = await dragFirstToEnd();
    await fire(first, "pointerup", x, 0);
    expect(fileOrder()).toEqual(["b.mp4", "c.mp4", "a.mp4"]);
  });
});

describe("on a landing page", () => {
  test("moving or removing clip 1 keeps the open tool; only a newly opened file starts on the page's tool", async () => {
    await show([{}]);
    await act(async () => root.render(createElement(VideoStudio, { initialTool: "size" })));
    expect(useVideoStore.getState().tool).toBe("size");
    await act(async () => useVideoStore.getState().setTool("trim"));
    await click(blocks()[1]);
    await click(button("Move left"));
    expect(fileOrder()).toEqual(["b.mp4", "a.mp4"]);
    expect(useVideoStore.getState().load).toMatchObject({ file: { name: "b.mp4" } });
    expect(useVideoStore.getState().tool).toBe("trim");
    await click(button("Remove clip"));
    expect(useVideoStore.getState().load).toMatchObject({ file: { name: "a.mp4" } });
    expect(useVideoStore.getState().tool).toBe("trim");
  });
});
