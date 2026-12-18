import { describe, expect, it } from "vitest";
import { VIDEO_TOOLS } from "./video-tools";

describe("VIDEO_TOOLS", () => {
  it("lists the editor first, then every tool, in menu order", () => {
    expect(VIDEO_TOOLS.map((t) => t.short)).toEqual([
      "Editor",
      "Compress",
      "Trim",
      "Merge",
      "Resize",
      "Crop",
      "Convert",
      "Speed",
      "Reverse",
      "Loop",
      "Rotate",
      "Split",
      "Mute",
      "Volume",
      "Text",
      "To GIF",
      "To MP3",
      "Save frame",
    ]);
    expect(VIDEO_TOOLS[0].href).toBe("/video");
  });

  it("puts every tool under /video/ with its own href, title and description", () => {
    const hrefs = VIDEO_TOOLS.map((t) => t.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const tool of VIDEO_TOOLS.slice(1)) expect(tool.href).toMatch(/^\/video\/[a-z0-9-]+$/);
    for (const tool of VIDEO_TOOLS) {
      expect(tool.title.length).toBeGreaterThan(0);
      expect(tool.description.length).toBeGreaterThan(0);
    }
  });
});
