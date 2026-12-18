import { afterEach, describe, expect, it, vi } from "vitest";

/** `SITE_URL` is read once at import, so each case sets the environment and imports a fresh copy. */
async function siteUrlWith(env: Record<string, string | undefined>): Promise<string> {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return (await import("./site")).SITE_URL;
}

afterEach(() => vi.unstubAllEnvs());

describe("SITE_URL", () => {
  it("uses NEXT_PUBLIC_SITE_URL when it is set", async () => {
    expect(await siteUrlWith({ NEXT_PUBLIC_SITE_URL: "https://zimonza.github.io/zimonza-photo-tools" })).toBe(
      "https://zimonza.github.io/zimonza-photo-tools"
    );
  });

  it("falls back to localhost, ignoring Vercel's production URL", async () => {
    expect(
      await siteUrlWith({ NEXT_PUBLIC_SITE_URL: undefined, VERCEL_PROJECT_PRODUCTION_URL: "zimonza.vercel.app" })
    ).toBe("http://localhost:3000");
  });
});
