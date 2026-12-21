import { defineConfig } from "@playwright/test";

/**
 * What current Chrome on Android sends (the reduced user agent), so the app treats the phone
 * project as a phone (`isMobileDevice`: quality preview starts off, phone engine estimates).
 */
const ANDROID_CHROME_UA =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36";

/** Port for the static server; `E2E_PORT` lets parallel worktrees each use their own. */
const PORT = Number(process.env.E2E_PORT) || 3200;

/** End-to-end tests run against the static export (`out/`), served on `PORT` (3200 by default). */
export default defineConfig({
  testDir: "e2e",
  timeout: 180_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [["list"]],
  webServer: {
    command: `npx serve@14 out -l ${PORT} --no-clipboard`,
    port: PORT,
    reuseExistingServer: true,
  },
  use: { baseURL: `http://localhost:${PORT}`, channel: "chrome" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 800 } } },
    {
      name: "phone",
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: ANDROID_CHROME_UA },
    },
  ],
});
