import { statSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import {
  expectPhoneDialog,
  exportDialog,
  gotoStudio,
  isPhone,
  openClip,
  openExport,
  openTool,
  presetPicker,
  recordClip,
  tapOrClick,
} from "./fixtures";

/** Long enough for the slowest output here (a split of three parts). */
const DONE_TIMEOUT = 150_000;

test.beforeEach(async ({ page }) => gotoStudio(page));

test("split Custom 5 s: a 12 s clip comes out as 3 parts, each downloadable, and Download all (ZIP) saves a ZIP", async ({ page }, info) => {
  await openClip(page, { seconds: 12, width: 640, height: 360 });
  const dialog = await openExport(page);
  await dialog.getByRole("button", { name: "Custom", exact: true }).click();
  await dialog.getByRole("textbox", { name: "Part length in seconds" }).fill("5");
  await expect(dialog.getByTestId("export-estimate")).toContainText("3 parts");
  await dialog.getByRole("button", { name: "Start export" }).click();

  const parts = dialog.getByRole("list", { name: "Parts" }).getByRole("listitem");
  await expect(parts).toHaveCount(3, { timeout: DONE_TIMEOUT });
  for (let n = 1; n <= 3; n++) await expect(parts.nth(n - 1)).toContainText(`test-clip-zimonza-part${n}.mp4`);
  if (isPhone(info)) await expectPhoneDialog(page, dialog);

  const [part] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("link", { name: "Download part 2" }).click()]);
  expect(part.suggestedFilename()).toBe("test-clip-zimonza-part2.mp4");

  const [zip] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Download all (ZIP)" }).click()]);
  expect(zip.suggestedFilename()).toBe("test-clip-zimonza.zip");
  expect(statSync(await zip.path()).size).toBeGreaterThan(0);
});

test("the WhatsApp Status preset opens the export view on the Status split", async ({ page }) => {
  await openClip(page, { seconds: 3 });
  await presetPicker(page).selectOption("whatsapp-status");
  const dialog = await openExport(page);
  await expect(dialog.getByRole("button", { name: /^WhatsApp Status \(\d+ s\)$/ })).toHaveAttribute("aria-pressed", "true");
});

test("GIF: exports a .gif from the editor and shows it", async ({ page }) => {
  await openClip(page, { seconds: 3, width: 640, height: 360 });
  const dialog = await openExport(page);
  await dialog.getByRole("button", { name: "GIF", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Best quality" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Start export" }).click();

  await expect(dialog.getByRole("heading", { name: "Your GIF is ready" })).toBeVisible({ timeout: DONE_TIMEOUT });
  const preview = dialog.getByRole("img", { name: "GIF preview" });
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0);

  const [gif] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("link", { name: "Download" }).click()]);
  expect(gif.suggestedFilename()).toBe("test-clip-zimonza.gif");
  expect(statSync(await gif.path()).size).toBeGreaterThan(0);
});

test("MP3: exports the sound as a .mp3 with a player", async ({ page }) => {
  await openClip(page, { seconds: 3, width: 640, height: 360 });
  const dialog = await openExport(page);
  await dialog.getByRole("button", { name: "MP3", exact: true }).click();
  await dialog.getByRole("button", { name: "Start export" }).click();

  await expect(dialog.getByRole("heading", { name: "Your MP3 is ready" })).toBeVisible({ timeout: DONE_TIMEOUT });
  await expect(dialog.locator("audio[controls]")).toHaveCount(1);
  const [mp3] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("link", { name: "Download" }).click()]);
  expect(mp3.suggestedFilename()).toBe("test-clip-zimonza.mp3");
  expect(statSync(await mp3.path()).size).toBeGreaterThan(0);
});

test.describe("Save frame", () => {
  const frameDialog = (page: Page) => page.getByRole("dialog", { name: "Save frame" });

  /** Open a 640×360 clip and Save frame from the Trim panel (both layouts have it there). */
  async function saveFrame(page: Page, info: TestInfo) {
    await openClip(page, { seconds: 3, width: 640, height: 360 });
    const trim = await openTool(page, info, "Trim");
    await tapOrClick(trim.getByRole("button", { name: "Save frame" }), info);
    const dialog = frameDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("img", { name: "Frame preview" })).toBeVisible({ timeout: DONE_TIMEOUT });
    return dialog;
  }

  test("JPG: the frame downloads as a .jpg", async ({ page }, info) => {
    const dialog = await saveFrame(page, info);
    await expect(dialog.getByRole("button", { name: "JPG", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(dialog).toContainText("640×360");
    if (isPhone(info)) await expectPhoneDialog(page, dialog);
    const [jpg] = await Promise.all([page.waitForEvent("download"), tapOrClick(dialog.getByRole("link", { name: "Download" }), info)]);
    expect(jpg.suggestedFilename()).toBe("test-clip-zimonza-frame.jpg");
    expect(statSync(await jpg.path()).size).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  test("Edit in photo tools lands on /resize/ with the frame as the one image in the queue", async ({ page }, info) => {
    const dialog = await saveFrame(page, info);
    await tapOrClick(dialog.getByRole("button", { name: "Edit in photo tools" }), info);
    await expect(page).toHaveURL(/\/resize\/$/);
    await expect(page.locator('button[aria-label^="Select "]')).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Select test-clip-zimonza-frame.jpg" })).toBeVisible();
  });

  test("the top bar has Save frame on computers", async ({ page }, info) => {
    test.skip(isPhone(info), "phones keep it in the Trim panel");
    await openClip(page, { seconds: 3, width: 640, height: 360 });
    const topBar = page.locator("header").filter({ has: page.getByRole("button", { name: "Export", exact: true }) });
    await topBar.getByRole("button", { name: "Save frame" }).click();
    await expect(frameDialog(page)).toBeVisible();
  });
});

test.describe("page intents", () => {
  test("/video/to-gif/: the export opens on GIF", async ({ page }, info) => {
    await page.goto("/video/to-gif/");
    await openClip(page, { seconds: 2 });
    await tapOrClick(page.getByRole("button", { name: "Export", exact: true }), info);
    await expect(exportDialog(page).getByRole("button", { name: "GIF", exact: true })).toHaveAttribute("aria-pressed", "true");
  });

  test("/video/split/: the export opens on the WhatsApp Status split", async ({ page }, info) => {
    await page.goto("/video/split/");
    await openClip(page, { seconds: 2 });
    await tapOrClick(page.getByRole("button", { name: "Export", exact: true }), info);
    await expect(exportDialog(page).getByRole("button", { name: /^WhatsApp Status/ })).toHaveAttribute("aria-pressed", "true");
  });

  test("/video/compress/: the export opens on a target size", async ({ page }, info) => {
    await page.goto("/video/compress/");
    await openClip(page, { seconds: 2 });
    await tapOrClick(page.getByRole("button", { name: "Export", exact: true }), info);
    const dialog = exportDialog(page);
    await expect(dialog.getByRole("button", { name: "Target", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("textbox", { name: "Target size (MB)" })).toBeVisible();
  });

  test("/video/frame/: Save frame opens once the file is ready", async ({ page }) => {
    await page.goto("/video/frame/");
    await openClip(page, { seconds: 2 });
    await expect(page.getByRole("dialog", { name: "Save frame" })).toBeVisible();
  });

  test("/video/merge/: + Add clip has focus and the strip says how to join clips, until a second clip is in", async ({ page }, info) => {
    // The short desktop window the shell keeps the timeline in view at; phones keep 390×844.
    if (!isPhone(info)) await page.setViewportSize({ width: 1280, height: 610 });
    await page.goto("/video/merge/");
    await openClip(page, { seconds: 2 });
    const timeline = page.getByRole("region", { name: "Timeline" });
    const hint = timeline.getByText("Add more clips with + to join them");
    await expect(hint).toBeVisible();
    await expect(page.getByRole("button", { name: "Add clip" })).toBeFocused();

    // The hint fits inside the timeline row, and the row is on screen.
    const row = (await timeline.boundingBox())!;
    const line = (await hint.boundingBox())!;
    expect(line.y).toBeGreaterThanOrEqual(row.y);
    expect(line.y + line.height).toBeLessThanOrEqual(row.y + row.height);
    expect(row.y + row.height).toBeLessThanOrEqual(page.viewportSize()!.height);

    await recordClip(page, { seconds: 2 });
    await expect(page.getByRole("list", { name: "Clips" }).getByRole("button")).toHaveCount(2);
    await expect(hint).toHaveCount(0);
  });
});
