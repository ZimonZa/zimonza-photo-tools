import { describe, expect, test } from "vitest";
import { ExportCanceledError } from "@/lib/video/errors";
import { exportGif } from "@/lib/video/outputs/gif";
import { BASE_RECIPE } from "@/lib/video/recipe";
import { isBlue, isRed, type Rgb } from "@/lib/video/test-utils/colors";
import { makeTestClip } from "@/lib/video/test-utils/make-clip";

interface GifStructure {
  width: number;
  height: number;
  /** Image descriptors, i.e. frames. */
  frames: number;
  /** Each frame's delay, in hundredths of a second. */
  delays: number[];
  /** The NETSCAPE2.0 loop count (0 = forever), or null without one. */
  loop: number | null;
}

/** Walks a GIF's blocks: the screen size, each frame's delay and the loop count. */
function readGif(bytes: Uint8Array): GifStructure {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tableSize = (packed: number) => (packed & 0x80 ? 3 * (1 << ((packed & 0x07) + 1)) : 0);
  const skipSubBlocks = (at: number) => {
    while (bytes[at] !== 0) at += bytes[at] + 1;
    return at + 1;
  };
  const out: GifStructure = { width: view.getUint16(6, true), height: view.getUint16(8, true), frames: 0, delays: [], loop: null };
  let at = 13 + tableSize(bytes[10]);
  while (at < bytes.length) {
    const block = bytes[at];
    if (block === 0x3b) return out;
    if (block === 0x21) {
      const label = bytes[at + 1];
      if (label === 0xf9) out.delays.push(view.getUint16(at + 4, true));
      if (label === 0xff && new TextDecoder().decode(bytes.subarray(at + 3, at + 14)) === "NETSCAPE2.0") {
        out.loop = view.getUint16(at + 16, true);
      }
      at = skipSubBlocks(at + 2);
    } else if (block === 0x2c) {
      out.frames++;
      at += 10 + tableSize(bytes[at + 9]);
      at = skipSubBlocks(at + 1);
    } else {
      throw new Error(`Unexpected GIF block 0x${block.toString(16)} at ${at}`);
    }
  }
  throw new Error("GIF has no trailer");
}

/** The colour at the centre of one GIF frame, decoded by the browser. */
async function centreOfFrame(gif: Blob, frameIndex: number): Promise<Rgb> {
  const decoder = new ImageDecoder({ data: await gif.arrayBuffer(), type: "image/gif" });
  try {
    const { image } = await decoder.decode({ frameIndex });
    try {
      const canvas = new OffscreenCanvas(image.displayWidth, image.displayHeight);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("No 2D context");
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1);
      return [data[0], data[1], data[2]];
    } finally {
      image.close();
    }
  } finally {
    decoder.close();
  }
}

describe("exportGif", () => {
  test("turns a 2 s red-to-blue clip into a looping GIF of about 20 frames", async () => {
    const file = await makeTestClip({ seconds: 2, width: 320, height: 180, audio: true, pattern: "halves" });
    const progress: number[] = [];
    const gif = await exportGif({ ...BASE_RECIPE, file }, { fps: 10, width: 160, onProgress: (p) => progress.push(p) });

    const bytes = new Uint8Array(await gif.blob.arrayBuffer());
    expect(new TextDecoder().decode(bytes.subarray(0, 6))).toBe("GIF89a");
    expect(gif.blob.type).toBe("image/gif");
    expect(gif.fileName).toBe("clip-zimonza.gif");
    expect(gif).toMatchObject({ width: 160, height: 90 });

    const structure = readGif(bytes);
    expect(structure).toMatchObject({ width: 160, height: 90, loop: 0 });
    expect(structure.frames).toBe(gif.frames);
    expect(gif.frames).toBeGreaterThanOrEqual(19);
    expect(gif.frames).toBeLessThanOrEqual(21);
    expect(new Set(structure.delays)).toEqual(new Set([10]));

    const first = await centreOfFrame(gif.blob, 0);
    const last = await centreOfFrame(gif.blob, gif.frames - 1);
    expect(isRed(first), `first frame ${first}`).toBe(true);
    expect(isBlue(last), `last frame ${last}`).toBe(true);

    expect(progress.length).toBeGreaterThan(2);
    expect(progress.every((p, i) => i === 0 || p >= progress[i - 1])).toBe(true);
    expect(progress[progress.length - 1]).toBeCloseTo(1, 5);
  });

  test("15 fps gives about 30 frames of 7/100 s", async () => {
    const file = await makeTestClip({ seconds: 2, width: 320, height: 180, audio: false, pattern: "moving" });
    const gif = await exportGif({ ...BASE_RECIPE, file }, { fps: 15, width: 160 });
    const structure = readGif(new Uint8Array(await gif.blob.arrayBuffer()));
    expect(structure.frames).toBeGreaterThanOrEqual(29);
    expect(structure.frames).toBeLessThanOrEqual(31);
    expect(new Set(structure.delays)).toEqual(new Set([7]));
  });

  test("aborting while the frames are encoded rejects with ExportCanceledError", async () => {
    const file = await makeTestClip({ seconds: 2, width: 320, height: 180, audio: false, pattern: "halves" });
    const controller = new AbortController();
    const run = exportGif(
      { ...BASE_RECIPE, file },
      {
        fps: 10,
        width: 160,
        signal: controller.signal,
        onProgress: (p) => {
          if (p > 0.7) controller.abort();
        },
      }
    );
    await expect(run).rejects.toBeInstanceOf(ExportCanceledError);
  });

  test("aborting during the export rejects with ExportCanceledError", async () => {
    const file = await makeTestClip({ seconds: 2, width: 320, height: 180, audio: false, pattern: "halves" });
    const controller = new AbortController();
    const run = exportGif(
      { ...BASE_RECIPE, file },
      {
        fps: 10,
        width: 160,
        signal: controller.signal,
        onStatus: (s) => {
          if (s.phase === "encoding") controller.abort();
        },
      }
    );
    await expect(run).rejects.toBeInstanceOf(ExportCanceledError);
  });
});
