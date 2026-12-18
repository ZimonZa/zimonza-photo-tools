import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LICENSES } from "./licenses";

const root = join(__dirname, "..");
const readJson = (path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));

describe("LICENSES", () => {
  it("lists every runtime dependency once", () => {
    const deps = Object.keys(readJson("package.json").dependencies).sort();
    const names = LICENSES.map((l) => l.name);
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual(deps);
  });

  it("gives each package the licence its own package.json declares, and an https link", () => {
    for (const entry of LICENSES) {
      expect(entry.license, entry.name).toBe(readJson(`node_modules/${entry.name}/package.json`).license);
      expect(entry.url, entry.name).toMatch(/^https:\/\//);
    }
  });

  it("links the sources the copyleft licences ask for", () => {
    const note = (name: string) => LICENSES.find((l) => l.name === name)?.note ?? "";
    expect(note("mediabunny")).toContain("https://github.com/Vanilagy/mediabunny");
    expect(note("@ffmpeg/core")).toMatch(/GPL/);
    expect(note("@ffmpeg/core")).toMatch(/x264/);
    expect(note("@ffmpeg/core")).toContain("https://github.com/FFmpeg/FFmpeg");
    expect(note("@ffmpeg/core")).toContain("https://github.com/ffmpegwasm/ffmpeg.wasm");
  });
});
