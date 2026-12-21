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

  it("names the version of the GPL engine the site serves, and links the licence texts", () => {
    const note = (name: string) => LICENSES.find((l) => l.name === name)?.note ?? "";
    const { version } = readJson("node_modules/@ffmpeg/core/package.json");
    // Pinned exactly, so an install can't serve a version the note doesn't name.
    expect(readJson("package.json").dependencies["@ffmpeg/core"]).toBe(version);
    expect(note("@ffmpeg/core")).toContain(`Version ${version}`);
    expect(note("@ffmpeg/core")).toContain(`Source: https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v${version} `);
    expect(note("@ffmpeg/core")).toContain("https://www.gnu.org/licenses/old-licenses/gpl-2.0.html");
    expect(note("libheif-js")).toContain("https://www.gnu.org/licenses/lgpl-3.0.html");
    expect(note("@mediabunny/aac-encoder")).toContain("https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html");
    expect(note("@mediabunny/mp3-encoder")).toContain("https://lame.sourceforge.io");
    expect(note("@mediabunny/mp3-encoder")).toContain("https://www.gnu.org/licenses/old-licenses/lgpl-2.0.html");
  });
});
