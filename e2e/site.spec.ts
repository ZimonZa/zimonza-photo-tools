import { expect, test, type Page } from "@playwright/test";
import { openClip, tapOrClick } from "./fixtures";

/* The site around the tools: name, menus, home page, SEO pages and About. */

test("the site is called ZimonZa Photo & Video Tools", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/Photo & Video Tools/);
  await expect(page.locator("footer")).toContainText("ZimonZa Photo & Video Tools");
});

test.describe("desktop menus", () => {
  test.skip(({ isMobile }) => isMobile, "the desktop header");

  const menuButton = (page: Page, name: "Photo" | "Video") => page.getByRole("button", { name, exact: true });
  const panelOf = async (page: Page, name: "Photo" | "Video") =>
    page.locator(`[id="${await menuButton(page, name).getAttribute("aria-controls")}"]`);

  test("the Video menu opens, lists Merge, and its link navigates", async ({ page }) => {
    await page.goto("/");
    const button = menuButton(page, "Video");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    const panel = await panelOf(page, "Video");
    await expect(panel).toBeHidden();

    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("link", { name: "Editor", exact: true })).toBeVisible();
    await panel.getByRole("link", { name: "Merge", exact: true }).click();
    await expect(page).toHaveURL(/\/video\/merge\/?$/);
    await expect(panel).toBeHidden();
  });

  test("Escape closes a menu and returns focus to its button; a click outside closes it too", async ({ page }) => {
    await page.goto("/");
    const video = menuButton(page, "Video");
    const panel = await panelOf(page, "Video");
    await video.click();
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(video).toBeFocused();
    await expect(video).toHaveAttribute("aria-expanded", "false");

    // Opening one menu closes the other; a click outside closes it.
    const photoPanel = await panelOf(page, "Photo");
    await video.click();
    await menuButton(page, "Photo").click();
    await expect(photoPanel).toBeVisible();
    await expect(panel).toBeHidden();
    await expect(photoPanel.getByRole("link", { name: "Image Resizer" })).toBeVisible();
    await page.mouse.click(1200, 700); // empty page, away from the panel
    await expect(photoPanel).toBeHidden();
  });

  test("the section a page is under has its menu button highlighted", async ({ page }) => {
    await page.goto("/resize/");
    await expect(menuButton(page, "Photo")).toHaveAttribute("data-active", "true");
    await expect(menuButton(page, "Video")).toHaveAttribute("data-active", "false");
    await page.goto("/video/");
    await expect(menuButton(page, "Photo")).toHaveAttribute("data-active", "false");
    await expect(menuButton(page, "Video")).toHaveAttribute("data-active", "true");
  });
});

test.describe("phone menus", () => {
  test.skip(({ isMobile }) => !isMobile, "the phone header");

  test("Photo and Video pill rows are both visible; the Video row starts with the editor and scrolls", async ({ page }) => {
    await page.goto("/");
    const photoRow = page.getByRole("navigation", { name: "Photo", exact: true });
    const videoRow = page.getByRole("navigation", { name: "Video", exact: true });
    await expect(photoRow).toBeVisible();
    await expect(videoRow).toBeVisible();
    await expect(photoRow.getByRole("link", { name: "Resize", exact: true })).toBeVisible();
    await expect(videoRow.getByRole("link").first()).toHaveText("Editor");

    const scroller = videoRow.locator("[data-scroll-row]");
    expect(await scroller.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await scroller.evaluate((el) => el.scrollTo({ left: 160 }));
    await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);

    // 44 px tap targets, and the page itself never scrolls sideways.
    for (const link of await videoRow.getByRole("link").all()) {
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});

test("the home page has a video section with its tools and the editor link", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/videos/i);
  const cta = page.getByRole("link", { name: "Open the video editor" });
  await expect(cta).toBeVisible();
  await expect(cta).toHaveAttribute("href", /\/video\/$/);
  const videoSection = page.getByRole("region", { name: "Video tools" });
  await expect(videoSection.getByRole("link", { name: /Compress Video/ })).toBeVisible();
  await expect(videoSection).toContainText(/videos? .*on your device/i);
  // The photo grid is still there.
  await expect(page.getByRole("region", { name: "Photo tools" }).getByRole("link", { name: /Image Resizer/ })).toBeVisible();
});

test("the footer links to both photo and video tools", async ({ page }) => {
  await page.goto("/");
  const footer = page.locator("footer");
  await expect(footer.getByRole("link", { name: "Image Resizer" })).toBeVisible();
  await expect(footer.getByRole("link", { name: "Merge Videos" })).toBeVisible();
  await expect(footer.getByRole("link", { name: "Video Editor" })).toHaveAttribute("href", /\/video\/$/);
});

test.describe("video landing pages", () => {
  const canonical = (page: Page) => page.locator('link[rel="canonical"]');

  test("/video/merge/ has its h1, a dropzone, the FAQ and a canonical link to itself", async ({ page }) => {
    await page.goto("/video/merge/");
    await expect(page).toHaveTitle(/Merge/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/merge/i);
    await expect(page.getByText("Drop a video here")).toBeVisible();
    await expect(page.getByRole("heading", { name: /Frequently asked/ })).toBeVisible();
    await expect(page.locator("dl dt").first()).toBeVisible();
    await expect(canonical(page)).toHaveAttribute("href", /\/video\/merge\/$/);
  });

  test("/video/speed/ has a working dropzone", async ({ page }) => {
    await page.goto("/video/speed/");
    await openClip(page);
    await expect(page.getByRole("navigation", { name: "Video tools" })).toBeVisible();
  });

  test("a tool page opens the editor on its own tool", async ({ page }) => {
    await page.goto("/video/rotate/");
    await openClip(page);
    const rail = page.getByRole("navigation", { name: "Video tools" });
    await expect(rail.getByRole("button", { name: "Rotate", exact: true })).toHaveAttribute("aria-pressed", "true");
  });

  test("a format page sets the output format: /video/mp4-to-webm/ exports WebM", async ({ page }, info) => {
    await page.goto("/video/mp4-to-webm/");
    await openClip(page);
    await tapOrClick(page.getByRole("button", { name: "Export", exact: true }), info);
    const dialog = page.getByRole("dialog", { name: "Export" });
    await expect(dialog.getByRole("button", { name: "WebM", exact: true })).toHaveAttribute("aria-pressed", "true");
  });

  test("the editor is indexable, with real metadata and a canonical link", async ({ page }) => {
    await page.goto("/video/");
    await expect(page).toHaveTitle(/Free Online Video Editor/);
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
    await expect(canonical(page)).toHaveAttribute("href", /\/video\/$/);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /video/i);
  });

  test("sitemap.xml lists the editor and every video page", async ({ request }) => {
    const xml = await (await request.get("/sitemap.xml")).text();
    expect(xml).toContain("/video/</loc>");
    expect(xml).toContain("/video/to-gif/</loc>");
    expect(xml).toContain("/video/mov-to-mp4/</loc>");
  });
});

test("About lists the open-source licences, with links, and the site's source", async ({ page }) => {
  await page.goto("/about/");
  const section = page.getByRole("region", { name: "Open-source licences" });
  await expect(section).toBeVisible();
  const mediabunny = section.getByRole("listitem").filter({ hasText: "mediabunny" }).first();
  await expect(mediabunny).toContainText("MPL-2.0");
  await expect(mediabunny.getByRole("link", { name: "mediabunny", exact: true })).toHaveAttribute("href", /^https:\/\//);
  await expect(section.getByRole("listitem").filter({ hasText: "@ffmpeg/core" })).toContainText("GPL");
  await expect(section.getByRole("link", { name: "https://github.com/ZimonZa/zimonza-photo-tools" })).toBeVisible();
});

test("the engine lab is gone", async ({ request }) => {
  expect((await request.get("/video/lab/")).status()).toBe(404);
});
