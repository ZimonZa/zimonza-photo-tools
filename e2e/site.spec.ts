import { expect, test } from "@playwright/test";

/* The site around the tools: name, menus, home page, SEO pages and About. */

test("the site is called ZimonZa Photo & Video Tools", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/Photo & Video Tools/);
  await expect(page.locator("footer")).toContainText("ZimonZa Photo & Video Tools");
});
