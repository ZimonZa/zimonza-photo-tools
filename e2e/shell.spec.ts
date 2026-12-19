import { expect, test, type Locator } from "@playwright/test";
import { endHandle, gotoStudio, isPhone, openClip, startHandle } from "./fixtures";

const TOOLS = ["Trim", "Crop", "Size", "Rotate", "Speed", "Effects", "Text", "Sound"];

test.beforeEach(async ({ page }) => gotoStudio(page));

/**
 * One clip for the whole shell. Phone sheets (opening, Done, staying on screen, no page scroll) are
 * phone.spec's; this keeps what it doesn't check.
 */
test("the editor shell: name and estimate, the tools, the desktop rail and panel, under the site header (full screen on phones)", async ({
  page,
}, info) => {
  await openClip(page);
  await expect(page.getByText(/≈ .* MB · 1280×720/)).toBeVisible();
  for (const name of TOOLS) await expect(page.getByRole("button", { name, exact: true })).toBeVisible();

  const box = async (loc: Locator) => (await loc.boundingBox())!;
  if (!isPhone(info)) {
    await expect(page.getByLabel("Tool settings")).toBeVisible();
    await expect(page.getByLabel("Timeline")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // The top bar starts in the rail's column, left of the preview.
    expect((await box(page.getByText("test-clip.mp4"))).x).toBeLessThan((await box(page.getByLabel("Preview", { exact: true }))).x);
  }

  // The studio fills the screen under the site header (phones hide it: the editor is full screen),
  // its top bar below it, the tools on screen.
  const tools = await box(page.getByRole("navigation", { name: "Video tools" }));
  expect(tools.y).toBeGreaterThanOrEqual(0);
  expect(tools.y + tools.height).toBeLessThanOrEqual(page.viewportSize()!.height + 0.5);
  const siteHeader = page.locator("body > div > header").first();
  const newVideo = await box(page.getByRole("button", { name: "New video" }));
  if (isPhone(info)) {
    await expect(siteHeader).toBeHidden();
    expect(newVideo.y).toBeGreaterThanOrEqual(0);
  } else {
    const head = await box(siteHeader);
    expect(newVideo.y).toBeGreaterThanOrEqual(head.y + head.height - 0.5);
  }
});

/**
 * Short desktop windows (a laptop with browser bars): the eight tools must not push the timeline out
 * of the editor. The rail scrolls inside itself instead, and every tool can still be reached.
 */
for (const size of [
  { width: 1366, height: 657 },
  { width: 1280, height: 610 },
]) {
  test(`a short desktop window (${size.width}×${size.height}) keeps the whole timeline on screen and every tool in reach`, async ({
    page,
  }, info) => {
    test.skip(isPhone(info), "Phones have their own layout (phone.spec).");
    await page.setViewportSize(size);
    await openClip(page);

    const inView = async (loc: Locator) => {
      const b = (await loc.boundingBox())!;
      expect(b.y, "top on screen").toBeGreaterThanOrEqual(-0.5);
      expect(b.y + b.height, "bottom on screen").toBeLessThanOrEqual(size.height + 0.5);
    };
    await inView(page.getByLabel("Timeline"));
    await inView(startHandle(page));
    await inView(endHandle(page));
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    const rail = page.getByRole("navigation", { name: "Video tools" });
    await inView(rail);
    for (const name of TOOLS) {
      const button = rail.getByRole("button", { name, exact: true });
      await button.scrollIntoViewIfNeeded();
      await inView(button);
      await button.click();
      await expect(page.getByLabel("Tool settings").getByRole("heading", { name })).toBeVisible();
    }
    // Scrolling the rail moved nothing else: the timeline is still whole.
    await inView(page.getByLabel("Timeline"));
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
}

test("New video returns to the dropzone", async ({ page }) => {
  await openClip(page);
  await page.getByRole("button", { name: "New video" }).click();
  await expect(page.getByText("Drop a video here")).toBeVisible();
});
