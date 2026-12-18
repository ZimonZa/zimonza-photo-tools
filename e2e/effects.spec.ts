import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { estimate, gotoStudio, isPhone, openClip, tapOrClick } from "./fixtures";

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
