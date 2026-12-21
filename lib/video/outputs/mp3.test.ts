import { afterEach, describe, expect, test, vi } from "vitest";
import type { VideoInfo } from "@/lib/video/engines/types";
import { ExportCanceledError, InvalidEditError, OutputUnsupportedError } from "@/lib/video/errors";
import type { ExportOptions, ExportResult } from "@/lib/video/export";
import { encodeMp3Audio, exportMp3, MP3_BITRATES, type Mp3Deps } from "@/lib/video/outputs/mp3";
import { BASE_RECIPE, MB, type EditRecipe } from "@/lib/video/recipe";

const INFO: VideoInfo = {
  durationSec: 10,
  startSec: 0,
  width: 1920,
  height: 1080,
  rotation: 0,
  videoCodec: "avc",
  audioCodec: "aac",
  hasAudio: true,
  readableByMediabunny: true,
};
const SILENT: VideoInfo = { ...INFO, audioCodec: null, hasAudio: false };

const named = (name: string) => new File([new Uint8Array(1)], name);
const file = named("Trip.MOV");
const recipe = (partial: Partial<EditRecipe> = {}): EditRecipe => ({ ...BASE_RECIPE, file, ...partial });

const video = new Blob([new Uint8Array(10)], { type: "video/mp4" });
const result: ExportResult = {
  blob: video,
  fileName: "x.mp4",
  parts: [{ blob: video, fileName: "x.mp4", startSec: 0, endSec: 1 }],
  engine: "webcodecs",
  width: 160,
  height: 90,
  attempts: 1,
  steppedDown: false,
  elapsedMs: 1,
  info: INFO,
};

function fakes(
  o: { infos?: Map<File, VideoInfo>; onExport?: (options: ExportOptions) => void; decodes?: boolean; exportProgress?: number[] } = {}
) {
  const probed: File[] = [];
  const calls: { recipe: EditRecipe; options: ExportOptions }[] = [];
  const encoded: { video: Blob; kbps: number }[] = [];
  const decodeAsked: string[] = [];
  const deps: Mp3Deps = {
    canDecode: async (kind) => {
      decodeAsked.push(kind);
      return o.decodes ?? true;
    },
    probe: async (f) => {
      probed.push(f);
      return o.infos?.get(f) ?? INFO;
    },
    exportVideo: async (r, options) => {
      calls.push({ recipe: r, options });
      for (const p of o.exportProgress ?? [0.5, 1]) options.onProgress?.(p);
      o.onExport?.(options);
      return result;
    },
    encodeMp3: async (v, { kbps, onProgress }) => {
      encoded.push({ video: v, kbps });
      onProgress(0.5);
      onProgress(1);
      return new Blob(["ID3"], { type: "audio/mpeg" });
    },
  };
  return { deps, probed, calls, encoded, decodeAsked };
}

describe("MP3_BITRATES", () => {
  test("offers 128 and 192 kbps", () => {
    expect(MP3_BITRATES).toEqual([128, 192]);
  });
});

describe("exportMp3", () => {
  test("exports the edits with their sound and a tiny picture, then encodes the sound", async () => {
    const { deps, calls, encoded } = fakes();
    const r = recipe({ container: "webm", splitSec: 10, size: { kind: "target", bytes: 5 * MB }, volume: 2 });
    const mp3 = await exportMp3(r, { kbps: 192 }, deps);
    expect(calls).toHaveLength(1);
    expect(calls[0].recipe).toEqual({
      ...r,
      muted: false,
      container: "mp4",
      splitSec: null,
      size: { kind: "quality", level: "high" },
      frame: { kind: "source", maxLongSide: 160 },
    });
    expect(encoded).toEqual([{ video, kbps: 192 }]);
    expect(mp3.fileName).toBe("Trip-zimonza.mp3");
    expect(mp3.blob.type).toBe("audio/mpeg");
  });

  test("a very thin picture gets a long side that keeps its short side encodable", async () => {
    const thin = { ...INFO, width: 4000, height: 200 };
    const { deps, calls } = fakes({ infos: new Map([[file, thin]]) });
    await exportMp3(recipe(), { kbps: 128 }, deps);
    // 17 px (16 plus a px against rounding) on the 200 px side of a 4000 × 200 picture.
    expect(calls[0].recipe.frame).toEqual({ kind: "source", maxLongSide: 340 });
  });

  test("muted: rejects with the plain message before any work", async () => {
    const { deps, probed, calls } = fakes();
    const run = exportMp3(recipe({ muted: true }), { kbps: 128 }, deps);
    await expect(run).rejects.toBeInstanceOf(InvalidEditError);
    await expect(run).rejects.toThrow("Turn the sound on to make an MP3.");
    expect(probed).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  test("no clip has sound: rejects with the plain message", async () => {
    const second = named("b.mp4");
    const { deps, calls } = fakes({ infos: new Map([[file, SILENT], [second, SILENT]]) });
    const r = recipe({ moreClips: [{ file: second, trim: null, crop: null }] });
    const run = exportMp3(r, { kbps: 128 }, deps);
    await expect(run).rejects.toBeInstanceOf(InvalidEditError);
    await expect(run).rejects.toThrow("This video has no sound to save as MP3.");
    expect(calls).toHaveLength(0);
  });

  test("one clip with sound in a merge is enough", async () => {
    const second = named("b.mp4");
    const { deps, probed, calls } = fakes({ infos: new Map([[file, SILENT], [second, INFO]]) });
    await exportMp3(recipe({ moreClips: [{ file: second, trim: null, crop: null }] }), { kbps: 128 }, deps);
    expect(probed).toEqual([file, second]);
    expect(calls).toHaveLength(1);
  });

  test("progress: the export fills 0 to 0.7, the MP3 0.7 to 1", async () => {
    const { deps } = fakes();
    const seen: number[] = [];
    await exportMp3(recipe(), { kbps: 128, onProgress: (p) => seen.push(p) }, deps);
    expect(seen.map((p) => Math.round(p * 100) / 100)).toEqual([0.35, 0.7, 0.85, 1]);
  });

  test("progress never goes back when the export restarts on the backup engine", async () => {
    const { deps } = fakes({ exportProgress: [0.6, 0.2, 1] });
    const seen: number[] = [];
    await exportMp3(recipe(), { kbps: 128, onProgress: (p) => seen.push(p) }, deps);
    expect(seen.map((p) => Math.round(p * 100) / 100)).toEqual([0.42, 0.42, 0.7, 0.85, 1]);
  });

  test("a browser that can't decode the sound rejects at once, before any probe or export", async () => {
    const { deps, probed, calls, encoded, decodeAsked } = fakes({ decodes: false });
    const run = exportMp3(recipe(), { kbps: 128 }, deps);
    await expect(run).rejects.toBeInstanceOf(OutputUnsupportedError);
    await expect(run).rejects.toThrow("This browser can't make MP3s. Try Chrome, Edge or Safari.");
    expect(decodeAsked).toEqual(["audio"]);
    expect(probed).toHaveLength(0);
    expect(calls).toHaveLength(0);
    expect(encoded).toHaveLength(0);
  });

  test("an aborted signal rejects with ExportCanceledError", async () => {
    const controller = new AbortController();
    controller.abort();
    const { deps, calls } = fakes();
    await expect(exportMp3(recipe(), { kbps: 128, signal: controller.signal }, deps)).rejects.toBeInstanceOf(ExportCanceledError);
    expect(calls).toHaveLength(0);
  });

  test("aborting during the export stops before the MP3 is encoded", async () => {
    const controller = new AbortController();
    const { deps, encoded } = fakes({ onExport: () => controller.abort() });
    await expect(exportMp3(recipe(), { kbps: 128, signal: controller.signal }, deps)).rejects.toBeInstanceOf(ExportCanceledError);
    expect(encoded).toHaveLength(0);
  });

  test("rejects a bitrate it doesn't offer", async () => {
    const { deps } = fakes();
    await expect(exportMp3(recipe(), { kbps: 64 }, deps)).rejects.toBeInstanceOf(RangeError);
  });
});

describe("encodeMp3Audio", () => {
  afterEach(() => {
    vi.doUnmock("mediabunny");
    vi.restoreAllMocks();
  });

  test("sound Mediabunny can't convert gets plain words; its reason codes go to the console only", async () => {
    const disposed: boolean[] = [];
    vi.doMock("mediabunny", () => {
      class Stub {
        dispose() {
          disposed.push(true);
        }
      }
      return {
        ALL_FORMATS: [],
        BlobSource: Stub,
        BufferTarget: Stub,
        Input: Stub,
        Mp3OutputFormat: Stub,
        Output: Stub,
        Quality: Stub,
        canEncodeAudio: async () => true,
        Conversion: { init: async () => ({ isValid: false, discardedTracks: [{ reason: "undecodable_source_codec" }] }) },
      };
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const run = encodeMp3Audio(video, { kbps: 128, signal: new AbortController().signal, onProgress: () => {} });
    await expect(run).rejects.toBeInstanceOf(OutputUnsupportedError);
    await expect(run).rejects.toThrow(/^This browser can't make an MP3 of this sound\.$/);
    expect(warn).toHaveBeenCalledWith(expect.any(String), "undecodable_source_codec");
    expect(disposed).toEqual([true]);
  });
});
