import { describe, expect, test } from "vitest";
import { applyPreset, PLATFORM_LIMITS, STUDIO_PRESETS, VIDEO_PRESETS, type PresetId } from "@/lib/video/presets";
import { BASE_RECIPE, MB } from "@/lib/video/recipe";

const byId = (id: PresetId) => {
  const p = VIDEO_PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`missing preset ${id}`);
  return p;
};
const r = { ...BASE_RECIPE, file: new File([], "a.mp4") };

describe("STUDIO_PRESETS", () => {
  test("hides WhatsApp Status and keeps every other preset", () => {
    expect(STUDIO_PRESETS.map((p) => p.id)).not.toContain("whatsapp-status");
    expect(STUDIO_PRESETS.map((p) => p.id)).toEqual(
      VIDEO_PRESETS.map((p) => p.id).filter((id) => id !== "whatsapp-status")
    );
  });
});

describe("applyPreset", () => {
  test("Instagram Reel is 1080x1920 cover in mp4", () => {
    expect(applyPreset(r, byId("ig-reel"))).toEqual({
      ...r,
      frame: { kind: "exact", width: 1080, height: 1920, fit: "cover" },
      container: "mp4",
    });
  });
  test("Instagram Post and Square frames", () => {
    expect(applyPreset(r, byId("ig-post")).frame).toEqual({ kind: "exact", width: 1080, height: 1350, fit: "cover" });
    expect(applyPreset(r, byId("ig-square")).frame).toEqual({ kind: "exact", width: 1080, height: 1080, fit: "cover" });
  });
  test("WhatsApp is 1280 long side, balanced quality", () => {
    expect(applyPreset(r, byId("whatsapp"))).toMatchObject({
      frame: { kind: "source", maxLongSide: 1280 },
      size: { kind: "quality", level: "balanced" },
      container: "mp4",
    });
  });
  test("WhatsApp Status splits into Status-length parts", () => {
    const out = applyPreset(r, byId("whatsapp-status"));
    expect(out.splitSec).toBe(PLATFORM_LIMITS.whatsappStatusSeconds);
    expect(out.container).toBe("mp4");
  });
  test("a destination preset after WhatsApp Status clears the split", () => {
    const status = applyPreset(r, byId("whatsapp-status"));
    expect(status.splitSec).toBe(90);
    for (const id of ["ig-reel", "ig-post", "ig-square", "whatsapp", "form"] as const) {
      expect(applyPreset(status, byId(id)).splitSec).toBeNull();
    }
  });
  test("Custom keeps the split", () => {
    expect(applyPreset({ ...r, splitSec: 30 }, byId("custom")).splitSec).toBe(30);
  });
  test("Form upload stores whole bytes", () => {
    const size = applyPreset(r, byId("form"), 2.5000001).size;
    expect(size.kind === "target" && Number.isInteger(size.bytes)).toBe(true);
  });
  test("Form upload targets the given MB, default 10", () => {
    expect(applyPreset(r, byId("form"), 25).size).toEqual({ kind: "target", bytes: 25 * MB });
    expect(applyPreset(r, byId("form")).size).toEqual({ kind: "target", bytes: 10 * MB });
  });
  test("Form upload is always MP4, even after WebM was picked", () => {
    expect(applyPreset({ ...r, container: "webm" }, byId("form")).container).toBe("mp4");
  });
  test("Custom changes nothing", () => {
    expect(applyPreset(r, byId("custom"))).toEqual(r);
  });
  test("labels", () => {
    expect(VIDEO_PRESETS.map((p) => p.label)).toEqual([
      "Instagram Reel / Story",
      "Instagram Post (4:5)",
      "Square (1:1)",
      "WhatsApp",
      "WhatsApp Status",
      "Form upload (under … MB)",
      "Custom",
    ]);
  });
});
