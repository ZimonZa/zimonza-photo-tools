import { describe, expect, it } from "vitest";
import { VIDEO_PAGE_TOOL_IDS, VIDEO_TOOL_PAGES, VIDEO_TOOLS } from "./video-tools";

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

describe("VIDEO_TOOL_PAGES", () => {
  const INTENTS = ["compress", "merge", "split", "gif", "mp3", "frame", "convert"];

  it("has a unique slug per page and only studio tool ids the editor knows", () => {
    const slugs = VIDEO_TOOL_PAGES.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect([...VIDEO_PAGE_TOOL_IDS].sort()).toEqual(["crop", "effects", "rotate", "size", "sound", "speed", "text", "trim"]);
    for (const page of VIDEO_TOOL_PAGES) {
      expect(page.slug).toMatch(/^[a-z0-9-]+$/);
      expect(VIDEO_PAGE_TOOL_IDS).toContain(page.tool);
      if (page.intent !== undefined) expect(INTENTS).toContain(page.intent);
    }
  });

  it("maps each page to its tool, intent and format", () => {
    const map = Object.fromEntries(
      VIDEO_TOOL_PAGES.map((p) => [p.slug, [p.tool, p.intent ?? null, p.container ?? null]])
    );
    expect(map).toEqual({
      compress: ["size", "compress", null],
      trim: ["trim", null, null],
      merge: ["trim", "merge", null],
      resize: ["size", null, null],
      crop: ["crop", null, null],
      convert: ["size", "convert", null],
      mute: ["sound", null, null],
      volume: ["sound", null, null],
      speed: ["speed", null, null],
      reverse: ["effects", null, null],
      loop: ["effects", null, null],
      rotate: ["rotate", null, null],
      split: ["trim", "split", null],
      "to-gif": ["size", "gif", null],
      "to-mp3": ["sound", "mp3", null],
      text: ["text", null, null],
      frame: ["trim", "frame", null],
      "mov-to-mp4": ["size", "convert", "mp4"],
      "webm-to-mp4": ["size", "convert", "mp4"],
      "mkv-to-mp4": ["size", "convert", "mp4"],
      "avi-to-mp4": ["size", "convert", "mp4"],
      "mp4-to-webm": ["size", "convert", "webm"],
    });
  });

  it("has a page for every menu link, so no menu link is a dead end", () => {
    const slugs = new Set(VIDEO_TOOL_PAGES.map((p) => p.slug));
    for (const tool of VIDEO_TOOLS.slice(1)) expect(slugs).toContain(tool.href.replace("/video/", ""));
  });

  it("gives every page its own copy, and a FAQ that says the video stays on the device", () => {
    const titles = VIDEO_TOOL_PAGES.map((p) => p.title);
    const descriptions = VIDEO_TOOL_PAGES.map((p) => p.description);
    expect(new Set(titles).size).toBe(titles.length);
    expect(new Set(descriptions).size).toBe(descriptions.length);
    for (const page of VIDEO_TOOL_PAGES) {
      expect(page.description.length, page.slug).toBeGreaterThan(70);
      expect(page.description.length, page.slug).toBeLessThanOrEqual(160);
      expect(page.h1.length, page.slug).toBeGreaterThan(0);
      expect(page.intro.length, page.slug).toBeGreaterThan(80);
      expect(page.faqs.length, page.slug).toBeGreaterThanOrEqual(3);
      expect(page.faqs.length, page.slug).toBeLessThanOrEqual(4);
      expect(page.faqs.some((f) => /stays on your (phone|device|computer)|never (leaves?|uploaded)/i.test(f.a)), page.slug).toBe(true);
    }
  });
});
