import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { estimate, gotoStudio, isPhone, openClip, previewCanvas, tapOrClick, track } from "./fixtures";

/** The hidden `<video>` the live preview draws from. */
const liveVideo = (page: Page) => page.getByLabel("Preview", { exact: true }).locator('video[aria-hidden="true"]');

/** The result's length on the estimate line ("… · MP4 · 0:04.0"), in seconds. */
async function estimateSec(page: Page): Promise<number> {
  const text = await estimate(page).innerText();
  const times = Array.from(text.matchAll(/(\d+):(\d\d\.\d)/g));
  if (!times.length) throw new Error(`No length on the estimate line: ${text}`);
  const [, min, sec] = times[times.length - 1];
  return Number(min) * 60 + Number(sec);
}

async function closeSheet(page: Page) {
  const sheet = page.getByRole("dialog");
  if (await sheet.count()) await sheet.getByRole("button", { name: "Done" }).tap();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** Open a tool's settings: the desktop side panel, or the phone's bottom sheet. */
async function openTool(page: Page, info: TestInfo, name: string): Promise<Locator> {
  const button = page.getByRole("navigation", { name: "Video tools" }).getByRole("button", { name, exact: true });
  if (isPhone(info)) {
    await closeSheet(page);
    await button.tap();
    const sheet = page.getByRole("dialog", { name });
    await expect(sheet).toBeVisible();
    return sheet;
  }
  await button.click();
  const panel = page.getByLabel("Tool settings");
  await expect(panel.getByRole("heading", { name })).toBeVisible();
  return panel;
}

test.beforeEach(async ({ page }) => gotoStudio(page));

test("Speed 2×: the preview plays twice as fast with the pitch kept, and the result is half as long", async ({ page }, info) => {
  await openClip(page);
  const before = await estimateSec(page);
  expect(before).toBeGreaterThan(3);

  const panel = await openTool(page, info, "Speed");
  const twice = panel.getByRole("button", { name: "2×", exact: true });
  await tapOrClick(twice, info);
  await expect(twice).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("slider", { name: "Speed" })).toHaveValue("2");
  await expect(panel.getByText("Voices keep their normal pitch.")).toBeVisible();

  await expect.poll(() => liveVideo(page).evaluate((v: HTMLVideoElement) => v.playbackRate)).toBe(2);
  expect(await liveVideo(page).evaluate((v: HTMLVideoElement) => v.preservesPitch)).toBe(true);
  await expect.poll(async () => Math.abs((await estimateSec(page)) - before / 2) <= 0.1).toBe(true);
});

/** Mean brightness (0..255) of the preview canvas, sampled on a grid. */
function brightness(page: Page): Promise<number> {
  return previewCanvas(page).evaluate((el: HTMLCanvasElement) => {
    const ctx = el.getContext("2d");
    if (!ctx || !el.width || !el.height) return -1;
    const { data } = ctx.getImageData(0, 0, el.width, el.height);
    let sum = 0;
    let n = 0;
    for (let i = 0; i < data.length; i += 4 * 97) {
      sum += (data[i] + data[i + 1] + data[i + 2]) / 3;
      n++;
    }
    return sum / n;
  });
}

/** Move the playhead to `fraction` of the clip by clicking (tapping) the timeline. Phones close the sheet first. */
async function seekTo(page: Page, info: TestInfo, fraction: number) {
  if (isPhone(info)) await closeSheet(page);
  const t = (await track(page).boundingBox())!;
  const at = { x: t.x + t.width * fraction, y: t.y + t.height / 2 };
  if (isPhone(info)) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
}

test("Effects: a 1 s fade in darkens the first frame, reverse shows its chip, and plays lengthen the result", async ({ page }, info) => {
  await openClip(page, { pattern: "quadrants" });
  const before = await estimateSec(page);
  await expect.poll(() => brightness(page)).toBeGreaterThan(60);

  let panel = await openTool(page, info, "Effects");
  const fadeIn = panel.getByRole("group", { name: "Fade in" }).getByRole("button", { name: "1 s", exact: true });
  await tapOrClick(fadeIn, info);
  await expect(fadeIn).toHaveAttribute("aria-pressed", "true");
  // The first frame plays at 0 s of the result: fully faded.
  await expect.poll(() => brightness(page)).toBeLessThan(10);
  const first = await brightness(page);

  await seekTo(page, info, 0.5);
  await expect.poll(() => brightness(page)).toBeGreaterThan(first + 50);

  panel = await openTool(page, info, "Effects");
  const chip = page.getByText("Reverse shows in the exported file and the quality preview");
  await expect(chip).toHaveCount(0);
  await tapOrClick(panel.getByRole("switch", { name: "Play backwards" }), info);
  await expect(panel.getByRole("switch", { name: "Play backwards" })).toHaveAttribute("aria-checked", "true");
  await expect(chip).toBeVisible();
  await expect(panel.getByText("The sound plays backwards too.")).toBeVisible();

  const plays = panel.getByRole("group", { name: "Plays" });
  await expect(plays.getByRole("button", { name: "Fewer plays" })).toBeDisabled();
  await tapOrClick(plays.getByRole("button", { name: "More plays" }), info);
  await expect(plays.locator("output")).toHaveText("2");
  await expect.poll(async () => Math.abs((await estimateSec(page)) - before * 2) <= 0.1).toBe(true);
});

test("Sound: the Volume slider sets the preview's volume up to 100 % and the recipe up to the limit", async ({ page }, info) => {
  await openClip(page);
  const panel = await openTool(page, info, "Sound");
  const volume = panel.getByRole("slider", { name: "Volume" });
  await expect(volume).toHaveValue("100");
  await expect(panel.getByText("Above 100 % is limited so it doesn't crackle.")).toBeVisible();

  await volume.focus();
  await page.keyboard.press("Home");
  await expect(panel.getByText("0%", { exact: true })).toBeVisible();
  await expect.poll(() => liveVideo(page).evaluate((v: HTMLVideoElement) => v.volume)).toBe(0);
  await page.keyboard.press("End");
  await expect(panel.getByText("300%", { exact: true })).toBeVisible();
  await expect.poll(() => liveVideo(page).evaluate((v: HTMLVideoElement) => v.volume)).toBe(1);

  // Sound off hides the slider; the No sound badge rules stay.
  await tapOrClick(panel.getByRole("radio", { name: "Off" }), info);
  await expect(volume).toHaveCount(0);
  await expect(estimate(page).getByText("No sound")).toBeVisible();
});

type Rgb = [number, number, number];

/** One pixel of the preview canvas at a fraction of its width and height. */
function pixel(page: Page, fx: number, fy: number): Promise<Rgb> {
  return previewCanvas(page).evaluate(
    (el: HTMLCanvasElement, [fx, fy]) => {
      const ctx = el.getContext("2d");
      if (!ctx || !el.width || !el.height) return [0, 0, 0] as Rgb;
      const d = ctx.getImageData(Math.floor(el.width * fx), Math.floor(el.height * fy), 1, 1).data;
      return [d[0], d[1], d[2]] as Rgb;
    },
    [fx, fy] as const
  );
}
const isWhite = ([r, g, b]: Rgb) => r > 200 && g > 200 && b > 200;

/** Put a file made in the page (`kind`: a 64×64 green PNG, or bytes that aren't an image) on the logo input. */
async function chooseLogo(page: Page, kind: "png" | "broken") {
  await page.evaluate(async (kind) => {
    let blob: Blob;
    if (kind === "png") {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 64;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#00ff00";
      ctx.fillRect(0, 0, 64, 64);
      blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), "image/png"));
    } else {
      blob = new Blob(["not a picture"], { type: "image/png" });
    }
    const input = document.querySelector('input[type=file][accept="image/png,image/jpeg"]') as HTMLInputElement;
    const dt = new DataTransfer();
    dt.items.add(new File([blob], kind === "png" ? "logo.png" : "broken.png", { type: "image/png" }));
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, kind);
}

test("Text: typed text drawn where the position grid says; a logo shows its thumbnail and draws; a broken image says why", async ({ page }, info) => {
  await openClip(page, { pattern: "quadrants" });
  const panel = await openTool(page, info, "Text");
  // Bottom centre, a little right of the middle: the white quadrant, under where a bottom box goes.
  const spot = () => pixel(page, 0.55, 0.94);
  await expect.poll(async () => isWhite(await spot())).toBe(true);

  await panel.getByRole("textbox", { name: "Text" }).fill("Hello");
  const bottom = panel.getByRole("group", { name: "Text position" }).getByRole("button", { name: "Bottom", exact: true });
  await expect(bottom).toHaveAttribute("aria-pressed", "false");
  expect(isWhite(await spot())).toBe(true);
  await tapOrClick(bottom, info);
  await expect(bottom).toHaveAttribute("aria-pressed", "true");
  // The half-black box now covers the spot.
  await expect.poll(async () => (await spot()).reduce((a, b) => a + b, 0)).toBeLessThan(450);

  // A broken image: the overlay's own message, and no logo.
  await chooseLogo(page, "broken");
  await expect(panel.getByRole("alert")).toHaveText("The watermark image can't be read. Use a PNG or JPG file.");
  await expect(panel.getByRole("img", { name: "Logo" })).toHaveCount(0);

  // A PNG: its thumbnail, its controls, and green in the bottom-right corner of the preview.
  const corner = () => pixel(page, 0.88, 0.85);
  expect(isWhite(await corner())).toBe(true);
  await chooseLogo(page, "png");
  await expect(panel.getByRole("img", { name: "Logo" })).toBeVisible();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(panel.getByRole("slider", { name: "Width" })).toHaveValue("20");
  await expect(panel.getByRole("slider", { name: "Opacity" })).toHaveValue("80");
  await expect
    .poll(async () => {
      const [r, g] = await corner();
      return r < 120 && g > 160;
    })
    .toBe(true);

  await tapOrClick(panel.getByRole("button", { name: "Remove logo" }), info);
  await expect(panel.getByRole("img", { name: "Logo" })).toHaveCount(0);
  await expect.poll(async () => isWhite(await corner())).toBe(true);
});
