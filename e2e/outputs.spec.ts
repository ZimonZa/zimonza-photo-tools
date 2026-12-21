import { statSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { gotoStudio, openClip, openExport, presetPicker } from "./fixtures";

/** Long enough for the slowest output here (a split of three parts). */
const DONE_TIMEOUT = 150_000;

test.beforeEach(async ({ page }) => gotoStudio(page));

test("split Custom 5 s: a 12 s clip comes out as 3 parts, each downloadable, and Download all (ZIP) saves a ZIP", async ({ page }) => {
  await openClip(page, { seconds: 12, width: 640, height: 360 });
  const dialog = await openExport(page);
  await dialog.getByRole("button", { name: "Custom", exact: true }).click();
  await dialog.getByRole("textbox", { name: "Part length in seconds" }).fill("5");
  await expect(dialog.getByTestId("export-estimate")).toContainText("3 parts");
  await dialog.getByRole("button", { name: "Start export" }).click();

  const parts = dialog.getByRole("list", { name: "Parts" }).getByRole("listitem");
  await expect(parts).toHaveCount(3, { timeout: DONE_TIMEOUT });
  for (let n = 1; n <= 3; n++) await expect(parts.nth(n - 1)).toContainText(`test-clip-zimonza-part${n}.mp4`);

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
