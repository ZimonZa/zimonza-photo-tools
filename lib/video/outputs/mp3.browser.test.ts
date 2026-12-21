import { ALL_FORMATS, BlobSource, Input, MP3 } from "mediabunny";
import { describe, expect, test } from "vitest";
import { InvalidEditError } from "@/lib/video/errors";
import { exportMp3 } from "@/lib/video/outputs/mp3";
import { BASE_RECIPE } from "@/lib/video/recipe";
import { analyzeAudio } from "@/lib/video/test-utils/audio";
import { makeTestClip } from "@/lib/video/test-utils/make-clip";

/** True for an ID3v2 tag or an MPEG audio frame sync at the start of the file. */
function startsLikeMp3(bytes: Uint8Array): boolean {
  const id3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
  const sync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
  return id3 || sync;
}

/** How Mediabunny reads the file back: its format, the audio track's codec and the length. */
async function readBack(blob: Blob) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const audio = await input.getPrimaryAudioTrack();
    return {
      isMp3: (await input.getFormat()) === MP3,
      codec: audio?.codec ?? null,
      hasVideo: (await input.getPrimaryVideoTrack()) !== null,
      durationSec: await input.computeDuration(),
    };
  } finally {
    input.dispose();
  }
}

describe("exportMp3", () => {
  test("saves a clip's 440 Hz tone as an MP3 of the same length", async () => {
    const file = await makeTestClip({ seconds: 2, width: 320, height: 180, audio: true, toneHz: 440 });
    const progress: number[] = [];
    const mp3 = await exportMp3({ ...BASE_RECIPE, file }, { kbps: 128, onProgress: (p) => progress.push(p) });

    expect(startsLikeMp3(new Uint8Array(await mp3.blob.arrayBuffer()))).toBe(true);
    expect(mp3.blob.type).toBe("audio/mpeg");
    expect(mp3.fileName).toBe("clip-zimonza.mp3");

    const back = await readBack(mp3.blob);
    expect(back).toMatchObject({ isMp3: true, codec: "mp3", hasVideo: false });
    expect(Math.abs(back.durationSec - 2)).toBeLessThanOrEqual(0.15);
    const sound = await analyzeAudio(mp3.blob, { fromSec: 0.2, toSec: 1.8 });
    expect(Math.abs(sound.dominantHz - 440)).toBeLessThan(5);
    expect(sound.purity).toBeGreaterThan(0.9);

    expect(progress.every((p, i) => i === 0 || p >= progress[i - 1])).toBe(true);
    expect(progress[progress.length - 1]).toBeCloseTo(1, 5);
  });

  test("keeps the edits: a 1 s trim gives 1 s of sound", async () => {
    const file = await makeTestClip({ seconds: 3, width: 320, height: 180, audio: true });
    const mp3 = await exportMp3({ ...BASE_RECIPE, file, trim: { start: 1, end: 2 } }, { kbps: 128 });
    const back = await readBack(mp3.blob);
    expect(Math.abs(back.durationSec - 1)).toBeLessThanOrEqual(0.15);
  });

  test("192 kbps makes a bigger file than 128 kbps, near each rate", async () => {
    const file = await makeTestClip({ seconds: 2, width: 320, height: 180, audio: true });
    const low = await exportMp3({ ...BASE_RECIPE, file }, { kbps: 128 });
    const high = await exportMp3({ ...BASE_RECIPE, file }, { kbps: 192 });
    expect(high.blob.size).toBeGreaterThan(low.blob.size);
    // Bytes for 2 s at each rate, with room for the header frames and padding.
    expect(low.blob.size).toBeGreaterThan(0.8 * 32_000);
    expect(low.blob.size).toBeLessThan(1.25 * 32_000);
    expect(high.blob.size).toBeGreaterThan(0.8 * 48_000);
    expect(high.blob.size).toBeLessThan(1.25 * 48_000);
  });

  test("a muted recipe rejects with the plain message", async () => {
    const file = await makeTestClip({ seconds: 1, width: 320, height: 180, audio: true });
    const run = exportMp3({ ...BASE_RECIPE, file, muted: true }, { kbps: 128 });
    await expect(run).rejects.toBeInstanceOf(InvalidEditError);
    await expect(run).rejects.toThrow("Turn the sound on to make an MP3.");
  });

  test("a clip without sound rejects with the plain message", async () => {
    const file = await makeTestClip({ seconds: 1, width: 320, height: 180, audio: false });
    const run = exportMp3({ ...BASE_RECIPE, file }, { kbps: 128 });
    await expect(run).rejects.toBeInstanceOf(InvalidEditError);
    await expect(run).rejects.toThrow("This video has no sound to save as MP3.");
  });
});
