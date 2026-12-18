import type { MetadataRoute } from "next";
import { FORMAT_PAIRS, PHOTO_TOOLS } from "@/lib/formats";
import { SITE_URL } from "@/lib/site";
import { VIDEO_TOOL_PAGES } from "@/lib/video-tools";

export default function sitemap(): MetadataRoute.Sitemap {
  const staticRoutes = ["", "/about", "/privacy", ...PHOTO_TOOLS.map((t) => t.href)];
  const pairRoutes = FORMAT_PAIRS.map((p) => `/${p.slug}`);
  const lastModified = new Date();

  const photoAndSite: MetadataRoute.Sitemap = [...staticRoutes, ...pairRoutes].map((path) => ({
    url: `${SITE_URL}${path}`,
    lastModified,
    changeFrequency: "monthly",
    priority: path === "" ? 1 : 0.7,
  }));

  // The video pages are listed with the trailing slash they are served at (`trailingSlash: true`).
  const video: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/video/`, lastModified, changeFrequency: "monthly", priority: 0.8 },
    ...VIDEO_TOOL_PAGES.map((page) => ({
      url: `${SITE_URL}/video/${page.slug}/`,
      lastModified,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
  ];

  return [...photoAndSite, ...video];
}
