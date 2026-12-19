/**
 * Canonical site URL used for metadata, sitemap, robots and OG/canonical links.
 *
 * Resolution order:
 *  1. NEXT_PUBLIC_SITE_URL — set by the GitHub Pages workflow (`.github/workflows/deploy.yml`)
 *     to the live address, https://zimonza.github.io/zimonza-photo-tools.
 *  2. localhost fallback for local development and tests.
 */
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
