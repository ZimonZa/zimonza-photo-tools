import { afterEach, describe, expect, test, vi } from "vitest";
import {
  canDecodeIntermediate,
  INTERMEDIATE_AUDIO_CONFIG,
  INTERMEDIATE_VIDEO_CONFIG,
} from "@/lib/video/outputs/decode-support";

/** A stand-in decoder class whose `isConfigSupported` answers as told and records what it was asked. */
function decoder(answer: () => Promise<{ supported?: boolean }>) {
  const asked: unknown[] = [];
  return {
    asked,
    ctor: Object.assign(function FakeDecoder() {}, {
      isConfigSupported: (config: unknown) => {
        asked.push(config);
        return answer();
      },
    }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the intermediate's codecs", () => {
  test("H.264 picture and AAC-LC 48 kHz stereo sound, as the export makes them", () => {
    expect(INTERMEDIATE_VIDEO_CONFIG).toMatchObject({ codec: "avc1.42001f" });
    expect(INTERMEDIATE_VIDEO_CONFIG.codedWidth).toBeGreaterThan(0);
    expect(INTERMEDIATE_VIDEO_CONFIG.codedHeight).toBeGreaterThan(0);
    expect(INTERMEDIATE_AUDIO_CONFIG).toEqual({ codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2 });
  });
});

describe("canDecodeIntermediate", () => {
  test("no VideoDecoder or AudioDecoder at all: can't", async () => {
    vi.stubGlobal("VideoDecoder", undefined);
    vi.stubGlobal("AudioDecoder", undefined);
    expect(await canDecodeIntermediate("video")).toBe(false);
    expect(await canDecodeIntermediate("audio")).toBe(false);
  });

  test("video: asks VideoDecoder about the intermediate's H.264 and takes its answer", async () => {
    const yes = decoder(async () => ({ supported: true }));
    vi.stubGlobal("VideoDecoder", yes.ctor);
    expect(await canDecodeIntermediate("video")).toBe(true);
    expect(yes.asked).toEqual([INTERMEDIATE_VIDEO_CONFIG]);

    vi.stubGlobal("VideoDecoder", decoder(async () => ({ supported: false })).ctor);
    expect(await canDecodeIntermediate("video")).toBe(false);
  });

  test("audio: asks AudioDecoder about the intermediate's AAC and takes its answer", async () => {
    const yes = decoder(async () => ({ supported: true }));
    vi.stubGlobal("AudioDecoder", yes.ctor);
    expect(await canDecodeIntermediate("audio")).toBe(true);
    expect(yes.asked).toEqual([INTERMEDIATE_AUDIO_CONFIG]);

    vi.stubGlobal("AudioDecoder", decoder(async () => ({ supported: false })).ctor);
    expect(await canDecodeIntermediate("audio")).toBe(false);
  });

  test("each check needs only its own decoder", async () => {
    vi.stubGlobal("VideoDecoder", decoder(async () => ({ supported: true })).ctor);
    vi.stubGlobal("AudioDecoder", undefined);
    expect(await canDecodeIntermediate("video")).toBe(true);
    expect(await canDecodeIntermediate("audio")).toBe(false);
  });

  test("a check that throws or rejects, or a missing answer, counts as can't", async () => {
    vi.stubGlobal("VideoDecoder", decoder(() => Promise.reject(new TypeError("bad config"))).ctor);
    expect(await canDecodeIntermediate("video")).toBe(false);
    vi.stubGlobal("VideoDecoder", decoder(async () => ({})).ctor);
    expect(await canDecodeIntermediate("video")).toBe(false);
    vi.stubGlobal(
      "AudioDecoder",
      decoder(() => {
        throw new Error("boom");
      }).ctor
    );
    expect(await canDecodeIntermediate("audio")).toBe(false);
  });
});
