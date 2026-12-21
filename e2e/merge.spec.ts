import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { endHandle, estimateSec, gotoStudio, isPhone, openClip, openTool, previewCanvas, recordClip, tapOrClick } from "./fixtures";

const strip = (page: Page) => page.getByRole("list", { name: "Clips" });
const blocks = (page: Page) => strip(page).getByRole("button");
const addClip = (page: Page) => page.getByRole("button", { name: "Add clip" });
const HINT = "Clips play in this order. Trim and crop are per clip; everything else applies to the whole video.";

/** The lengths (s) the blocks show, in play order; NaN for a clip still being read. */
async function blockLengths(page: Page): Promise<number[]> {
  const labels = await blocks(page).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? ""));
  return labels.map((label) => {
    const m = /(\d+):(\d\d\.\d)$/.exec(label);
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  });
}

/** Add a recorded clip through "+ Add clip" (its hidden input is the first file input once a clip is open). */
async function addRecordedClip(page: Page, seconds: number, count: number) {
  await expect(addClip(page)).toBeEnabled();
  await recordClip(page, { seconds, pattern: "quadrants" });
  await expect(blocks(page)).toHaveCount(count);
  await expect.poll(async () => (await blockLengths(page)).every(Number.isFinite), { timeout: 30_000 }).toBe(true);
}

/** A 4 s clip, then a 2 s one (still quadrants) added after it. Returns their lengths. */
async function openTwoClips(page: Page): Promise<[number, number]> {
  await openClip(page, { seconds: 4 });
  await addRecordedClip(page, 2, 2);
  const [a, b] = await blockLengths(page);
  expect(a).toBeGreaterThan(3);
  expect(b).toBeLessThan(3);
  return [a, b];
}

/** Whether the preview's top-left quarter is the quadrant clip's red (the active clip is that one). */
function previewTopLeftIsRed(page: Page): Promise<boolean> {
  return previewCanvas(page).evaluate((el: HTMLCanvasElement) => {
    const d = el.getContext("2d")!.getImageData(Math.round(el.width / 4), Math.round(el.height / 4), 1, 1).data;
    return d[0] > 220 && d[1] < 40 && d[2] < 40;
  });
}

const near = (target: number, within: number) => (n: number) => Math.abs(n - target) <= within;

test.beforeEach(async ({ page }) => gotoStudio(page));

test("two clips: a block each, reorder, a per-clip trim, and the export is as long as the trims together", async ({ page }, info: TestInfo) => {
  test.setTimeout(240_000);
  const [a, b] = await openTwoClips(page);
  await expect(page.getByText(HINT)).toBeVisible();
  await expect.poll(async () => near(a + b, 0.15)(await estimateSec(page))).toBe(true);

  // Select clip 2 and move it first: the preview shows it, and it stays the selected one.
  await tapOrClick(blocks(page).nth(1), info);
  await expect(blocks(page).nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => previewTopLeftIsRed(page)).toBe(true);
  await tapOrClick(page.getByRole("button", { name: "Move left" }), info);
  await expect.poll(() => blockLengths(page)).toEqual([b, a]);
  await expect(blocks(page).nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Move left" })).toBeDisabled();

  // Trim the (new) clip 2 by a second: its block and the whole result get a second shorter.
  await tapOrClick(blocks(page).nth(1), info);
  await expect(blocks(page).nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => previewTopLeftIsRed(page)).toBe(false);
  const before = await estimateSec(page);
  await endHandle(page).focus();
  await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(async () => near(a - 1, 0.15)((await blockLengths(page))[1])).toBe(true);
  await expect.poll(async () => near(before - 1, 0.15)(await estimateSec(page))).toBe(true);
  // Clip 1 keeps its own (whole) length.
  expect((await blockLengths(page))[0]).toBe(b);

  const total = await estimateSec(page);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Start export" }).click();
  const video = dialog.getByLabel("Exported video");
  await expect(video).toBeVisible({ timeout: 200_000 });
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.duration)).toBeGreaterThan(0);
  const duration = await video.evaluate((v: HTMLVideoElement) => v.duration);
  expect(Math.abs(duration - (b + a - 1)), `exported ${duration} s, trims ${b} + ${a - 1} s`).toBeLessThanOrEqual(0.3);
  expect(Math.abs(duration - total)).toBeLessThanOrEqual(0.3);
});

test("phone: the strip scrolls sideways while + Add clip and the clip buttons stay 44 px targets on screen", async ({ page }, info) => {
  test.skip(!isPhone(info), "The phone layout.");
  await openTwoClips(page);
  await addRecordedClip(page, 1, 3);

  const viewport = page.viewportSize()!;
  for (const name of ["Add clip", "Move left", "Move right", "Remove clip"]) {
    const box = (await page.getByRole("button", { name }).boundingBox())!;
    expect(box.width, name).toBeGreaterThanOrEqual(44);
    expect(box.height, name).toBeGreaterThanOrEqual(44);
    expect(box.x, name).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, name).toBeLessThanOrEqual(viewport.width + 0.5);
    expect(box.y + box.height, name).toBeLessThanOrEqual(viewport.height + 0.5);
  }
  expect((await blocks(page).first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const scroll = await strip(page).evaluate((el) => ({
    overflow: getComputedStyle(el).overflowX,
    sideways: el.scrollWidth > el.clientWidth,
  }));
  expect(scroll).toEqual({ overflow: "auto", sideways: true });
  // Only the strip scrolls: the page itself neither scrolls sideways nor down.
  expect(await page.evaluate(() => [document.documentElement.scrollWidth <= window.innerWidth, window.scrollY])).toEqual([
    true,
    0,
  ]);
  // The track for the active clip is still there under the strip.
  await expect(endHandle(page)).toBeInViewport();
});

test("desktop: dragging a block reorders the clips, and a short window keeps the timeline row's height", async ({ page }, info) => {
  test.skip(isPhone(info), "Phones reorder with the buttons (the strip scrolls under a finger).");
  await page.setViewportSize({ width: 1280, height: 610 });
  const [a, b] = await openTwoClips(page);

  const timeline = (await page.getByLabel("Timeline").boundingBox())!;
  expect(timeline.height).toBeCloseTo(104, 0);
  expect(timeline.y + timeline.height).toBeLessThanOrEqual(610.5);
  await expect(endHandle(page)).toBeInViewport({ ratio: 1 });
  await expect(addClip(page)).toBeInViewport({ ratio: 1 });

  const first = (await blocks(page).nth(0).boundingBox())!;
  const second = (await blocks(page).nth(1).boundingBox())!;
  const y = first.y + first.height / 2;
  await page.mouse.move(first.x + first.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(second.x + second.width * 0.8, y, { steps: 8 });
  await expect(page.getByTestId("clip-drop-line")).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId("clip-drop-line")).toHaveCount(0);
  await expect.poll(() => blockLengths(page)).toEqual([b, a]);
  // The dragged clip is the selected one.
  await expect(blocks(page).nth(1)).toHaveAttribute("aria-pressed", "true");
});

test("a landing page: moving or removing clip 1 keeps the open tool (and phones keep the strip)", async ({ page }, info) => {
  // Compress opens on Size; the person switches to Trim to work on the clips.
  await page.goto("/video/compress/");
  await expect(page.getByText("Drop a video here")).toBeVisible();
  await openClip(page, { seconds: 3 });
  await openTool(page, info, "Trim");
  const trimOpen = isPhone(info)
    ? page.getByRole("dialog", { name: "Trim" })
    : page.getByLabel("Tool settings").getByRole("heading", { name: "Trim" });
  await addRecordedClip(page, 2, 2);
  const [a, b] = await blockLengths(page);

  await tapOrClick(blocks(page).nth(1), info);
  await tapOrClick(page.getByRole("button", { name: "Move left" }), info);
  await expect.poll(() => blockLengths(page)).toEqual([b, a]);
  await expect(trimOpen).toBeVisible();
  await expect(strip(page)).toBeVisible();

  // Clip 1 (now the moved one) is selected: removing it leaves one clip, still on Trim.
  await tapOrClick(page.getByRole("button", { name: "Remove clip" }), info);
  await expect(strip(page)).toHaveCount(0);
  await expect(trimOpen).toBeVisible();
  await expect(endHandle(page)).toBeVisible();
});

test.describe("a touch screen at desktop width (touch laptop, tablet in landscape)", () => {
  test.use({ hasTouch: true, viewport: { width: 1280, height: 610 } });

  test("the strip's targets stay 44 px, and the timeline row keeps its 104 px", async ({ page }, info) => {
    test.skip(isPhone(info), "Phones have their own layout.");
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    await openTwoClips(page);
    for (const target of [
      page.getByRole("button", { name: "Move left" }),
      page.getByRole("button", { name: "Move right" }),
      page.getByRole("button", { name: "Remove clip" }),
      addClip(page),
      blocks(page).first(),
    ]) {
      const box = (await target.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
    const timeline = (await page.getByLabel("Timeline").boundingBox())!;
    expect(timeline.height).toBeCloseTo(104, 0);
    expect(timeline.y + timeline.height).toBeLessThanOrEqual(610.5);
    await expect(endHandle(page)).toBeInViewport({ ratio: 1 });
    await expect(strip(page)).toBeInViewport({ ratio: 1 });
  });
});
