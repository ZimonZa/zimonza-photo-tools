import { expect, test, type Locator, type Page } from "@playwright/test";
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
    const { width, height } = page.viewportSize()!;
    await page.mouse.click(width - 40, height - 60); // empty page, away from the panel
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
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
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
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/merge/i);
    await expect(page.getByText("Drop a video here")).toBeVisible();
    await expect(page.getByRole("heading", { name: /Frequently asked/ })).toBeVisible();
    await expect(page.locator("dl dt").first()).toBeVisible();
    await expect(canonical(page)).toHaveAttribute("href", /\/video\/merge\/$/);
  });

  test("/video/merge/'s social cards carry its own title and description", async ({ page }) => {
    await page.goto("/video/merge/");
    const meta = (attr: string, key: string) => page.locator(`meta[${attr}="${key}"]`);
    const ogTitle = await meta("property", "og:title").getAttribute("content");
    const description = await meta("name", "description").getAttribute("content");
    expect(ogTitle).toMatch(/^Merge Videos/);
    await expect(meta("name", "twitter:card")).toHaveAttribute("content", "summary");
    await expect(meta("name", "twitter:title")).toHaveAttribute("content", ogTitle!);
    await expect(meta("name", "twitter:description")).toHaveAttribute("content", description!);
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

  test("the editor is indexable, with an h1, real metadata and a canonical link", async ({ page }) => {
    await page.goto("/video/");
    await expect(page).toHaveTitle(/Free Online Video Editor/);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Video Editor/);
    await expect(page.getByText("Drop a video here")).toBeVisible();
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
  const ffmpegCore = section.getByRole("listitem").filter({ hasText: "@ffmpeg/core" });
  await expect(ffmpegCore).toContainText("GPL");
  // A full stop after a URL in a note is not part of the link.
  await expect(ffmpegCore.getByRole("link", { name: "https://github.com/FFmpeg/FFmpeg", exact: true })).toHaveAttribute(
    "href",
    "https://github.com/FFmpeg/FFmpeg"
  );
  await expect(section.getByRole("link", { name: "https://github.com/ZimonZa/zimonza-photo-tools" })).toBeVisible();
});

test("the engine lab is gone", async ({ request }) => {
  expect((await request.get("/video/lab/")).status()).toBe(404);
});

test.describe("the open editor", () => {
  const box = async (loc: Locator) => (await loc.boundingBox())!;
  const toolBar = (page: Page) => page.getByRole("navigation", { name: "Video tools" });
  const newVideo = (page: Page) => page.getByRole("button", { name: "New video" });
  const editing = (page: Page) => page.evaluate(() => document.documentElement.hasAttribute("data-video-editing"));

  test("phones: the editor takes the whole screen; New video brings the site back", async ({ page, isMobile }) => {
    test.skip(!isMobile, "phones only");
    await page.goto("/video/");
    await expect(page.getByRole("banner")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await openClip(page);

    await expect(page.getByRole("banner")).toBeHidden();
    await expect(page.getByRole("contentinfo")).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toBeHidden();
    expect(await editing(page)).toBe(true);
    // The top bar at the top, the preview and the tool bar on screen, the tool bar at the bottom.
    const height = page.viewportSize()!.height;
    expect((await box(newVideo(page))).y).toBeLessThan(12);
    const preview = await box(page.getByLabel("Preview", { exact: true }));
    expect(preview.y).toBeGreaterThanOrEqual(0);
    expect(preview.height).toBeGreaterThan(100);
    const tools = await box(toolBar(page));
    expect(tools.y + tools.height).toBeLessThanOrEqual(height + 0.5);
    expect(tools.y + tools.height).toBeGreaterThan(height - 2);
    // Nothing else on the page: it doesn't scroll.
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height + 1);

    await newVideo(page).tap();
    await expect(page.getByText("Drop a video here")).toBeVisible();
    await expect(page.getByRole("banner")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await editing(page)).toBe(false);
  });

  test("phones: a landing page gives the open editor the whole screen too", async ({ page, isMobile }) => {
    test.skip(!isMobile, "phones only");
    await page.goto("/video/trim/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await openClip(page);
    await expect(page.getByRole("banner")).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toBeHidden();
    await expect(page.getByRole("heading", { name: /Frequently asked/ })).toBeHidden();
    expect((await box(newVideo(page))).y).toBeLessThan(12);
    const tools = await box(toolBar(page));
    expect(tools.y + tools.height).toBeLessThanOrEqual(page.viewportSize()!.height + 0.5);

    await newVideo(page).tap();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("banner")).toBeVisible();
  });

  test("desktop: the site header stays; a landing page's intro makes room for the editor", async ({ page, isMobile }) => {
    test.skip(isMobile, "desktop only");
    await page.goto("/video/trim/");
    await openClip(page);
    const banner = page.getByRole("banner");
    await expect(banner).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeHidden();
    // The editor sits right under the header and fits the window.
    const head = await box(banner);
    const top = await box(newVideo(page));
    expect(top.y).toBeGreaterThanOrEqual(head.y + head.height - 0.5);
    expect(top.y).toBeLessThan(head.y + head.height + 24);
    const tools = await box(toolBar(page));
    expect(tools.y + tools.height).toBeLessThanOrEqual(page.viewportSize()!.height + 0.5);

    await newVideo(page).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(banner).toBeVisible();
  });

  test("desktop: a file opened on a scrolled page starts at the top, under the header", async ({ page, isMobile }) => {
    test.skip(isMobile, "desktop only");
    await page.goto("/video/trim/");
    // Down to the FAQ (instant: the page scrolls smoothly by default).
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
    await openClip(page);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    const head = await box(page.getByRole("banner"));
    expect((await box(newVideo(page))).y).toBeGreaterThanOrEqual(head.y + head.height - 0.5);
  });
});

test("the logo link has a name at every width", async ({ page }) => {
  await page.goto("/about/");
  await expect(page.getByRole("banner").getByRole("link", { name: /ZimonZa Photo & Video Tools.*home/i })).toBeVisible();
});
