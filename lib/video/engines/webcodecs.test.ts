import { describe, expect, test } from "vitest";
import type { TimelineJob, VideoInfo } from "@/lib/video/engines/types";
import type { EncodedPacket, Output } from "mediabunny";
import {
  checkFastEngine,
  initWithBitrateFallback,
  watchEncodedVideo,
  type BitrateMode,
  type DeviceEncoders,
} from "@/lib/video/engines/webcodecs";

type Discard = { reason: string; track: { isVideoTrack(): boolean } };

function fakeConversion(discardedTracks: Discard[]) {
  return { discardedTracks, disposed: false };
}

const videoTrack = { isVideoTrack: () => true };
const audioTrack = { isVideoTrack: () => false };

describe("initWithBitrateFallback", () => {
  test("keeps constant bitrate when the device can encode with it", async () => {
    const modes: BitrateMode[] = [];
    const result = await initWithBitrateFallback(
      async (mode) => {
        modes.push(mode);
        return fakeConversion([]);
      },
      async (c) => {
        c.disposed = true;
      }
    );
    expect(result.mode).toBe("constant");
    expect(modes).toEqual(["constant"]);
  });

  test("retries with variable bitrate when constant can't encode the video", async () => {
    const modes: BitrateMode[] = [];
    const first = fakeConversion([{ reason: "no_encodable_target_codec", track: videoTrack }]);
    const second = fakeConversion([]);
    const result = await initWithBitrateFallback(
      async (mode) => {
        modes.push(mode);
        return mode === "constant" ? first : second;
      },
      async (c) => {
        c.disposed = true;
      }
    );
    expect(modes).toEqual(["constant", "variable"]);
    expect(result).toEqual({ conversion: second, mode: "variable" });
    expect(first.disposed).toBe(true);
  });

  test("does not retry for problems a bitrate mode can't fix", async () => {
    const modes: BitrateMode[] = [];
    await initWithBitrateFallback(
      async (mode) => {
        modes.push(mode);
        return fakeConversion([
          { reason: "undecodable_source_codec", track: videoTrack },
          { reason: "no_encodable_target_codec", track: audioTrack },
        ]);
      },
      async () => {}
    );
    expect(modes).toEqual(["constant"]);
  });
});

describe("checkFastEngine", () => {
  const INFO: VideoInfo = {
    durationSec: 10,
    startSec: 0,
    width: 640,
    height: 360,
    rotation: 0,
    videoCodec: "avc",
    audioCodec: "aac",
    hasAudio: true,
    readableByMediabunny: true,
  };
  const WITH_AUDIO = { width: 640, height: 360, videoBps: 1_000_000, audioBps: 96_000, steppedDown: false };
  const MUTED = { ...WITH_AUDIO, audioBps: 0 };
  const encoders = (o: Partial<DeviceEncoders> = {}): DeviceEncoders => ({
    hasVideoEncoder: () => true,
    canEncodeVideo: async () => true,
    canEncodeAudio: async () => true,
    ...o,
  });
  const noOpus = encoders({ canEncodeAudio: async (codec) => codec !== "opus" });

  test("WebM with audio needs an Opus encoder, and a smaller size wouldn't help", async () => {
    expect(await checkFastEngine(INFO, WITH_AUDIO, "webm", noOpus)).toEqual({
      ok: false,
      reason: "This browser can't encode Opus audio for WebM.",
    });
  });

  test("Opus doesn't matter without audio, or for MP4 (AAC has a software encoder)", async () => {
    expect(await checkFastEngine(INFO, MUTED, "webm", noOpus)).toEqual({ ok: true });
    expect(await checkFastEngine({ ...INFO, hasAudio: false, audioCodec: null }, WITH_AUDIO, "webm", noOpus)).toEqual({
      ok: true,
    });
    expect(await checkFastEngine(INFO, WITH_AUDIO, "mp4", encoders({ canEncodeAudio: async () => false }))).toEqual({
      ok: true,
    });
  });

  test("a video size the device can't encode may work smaller", async () => {
    expect(await checkFastEngine(INFO, WITH_AUDIO, "mp4", encoders({ canEncodeVideo: async () => false }))).toEqual({
      ok: false,
      reason: "This browser can't encode H.264 at 640×360.",
      smallerMayWork: true,
    });
  });

  test("tries variable bitrate when constant can't encode", async () => {
    const modes: BitrateMode[] = [];
    const check = await checkFastEngine(
      INFO,
      WITH_AUDIO,
      "mp4",
      encoders({
        canEncodeVideo: async (_c, _p, mode) => {
          modes.push(mode);
          return mode === "variable";
        },
      })
    );
    expect(check).toEqual({ ok: true });
    expect(modes).toEqual(["constant", "variable"]);
  });

  describe("with a timeline", () => {
    const timeline = (infos: VideoInfo[]): TimelineJob => ({
      clips: infos.map((info) => ({ file: new File([], "clip.mp4"), info, crop: null, fit: null })),
      segments: [],
      totalSec: 10,
      window: { start: 0, end: 10 },
      volume: 1,
      fadeInSec: 0,
      fadeOutSec: 0,
      text: null,
      watermark: null,
    });

    test("every clip must be readable, and the reason names the clip", async () => {
      const unreadable = { ...INFO, readableByMediabunny: false };
      expect(await checkFastEngine(INFO, MUTED, "mp4", encoders(), timeline([INFO, INFO]))).toEqual({ ok: true });
      expect(await checkFastEngine(INFO, MUTED, "mp4", encoders(), timeline([INFO, INFO, unreadable]))).toEqual({
        ok: false,
        reason: "The fast engine can't read clip 3.",
      });
      // Clip 1 is also `info`; in a timeline it is named like the others.
      expect(await checkFastEngine(unreadable, MUTED, "mp4", encoders(), timeline([unreadable, INFO]))).toEqual({
        ok: false,
        reason: "The fast engine can't read clip 1.",
      });
      // Without a timeline the message is unchanged.
      expect(await checkFastEngine(unreadable, MUTED, "mp4", encoders())).toEqual({
        ok: false,
        reason: "The fast engine can't read this file type.",
      });
    });

    test("audio in the plan needs Opus for WebM even when clip 1 is silent", async () => {
      const silent = { ...INFO, hasAudio: false, audioCodec: null };
      expect(await checkFastEngine(silent, WITH_AUDIO, "webm", noOpus, timeline([silent, INFO]))).toEqual({
        ok: false,
        reason: "This browser can't encode Opus audio for WebM.",
      });
    });
  });
});

describe("watchEncodedVideo", () => {
  test("reports each video packet's end time as the muxer receives it, and still muxes it", async () => {
    const muxed: unknown[] = [];
    const muxer = {
      async addEncodedVideoPacket(track: unknown, packet: EncodedPacket, meta?: unknown) {
        muxed.push([this === muxer, track, packet.timestamp, meta]);
      },
    };
    const ends: number[] = [];
    expect(watchEncodedVideo({ _muxer: muxer } as unknown as Output, (end) => ends.push(end))).toBe(true);
    await muxer.addEncodedVideoPacket("t", { timestamp: 1, duration: 0.5 } as EncodedPacket, "m");
    await muxer.addEncodedVideoPacket("t", { timestamp: 0.5, duration: 0.5 } as EncodedPacket);
    expect(ends).toEqual([1.5, 1]);
    expect(muxed).toEqual([
      [true, "t", 1, "m"],
      [true, "t", 0.5, undefined],
    ]);
  });

  test("a progress report that throws never costs a packet, and every argument reaches the muxer", async () => {
    const muxed: unknown[][] = [];
    const muxer = {
      async addEncodedVideoPacket(...args: unknown[]) {
        muxed.push(args);
      },
    };
    watchEncodedVideo({ _muxer: muxer } as unknown as Output, () => {
      throw new Error("progress UI broke");
    });
    // Mediabunny calls `add(...).catch(...)`: the call itself must not throw, and the packet is muxed.
    const packet = { timestamp: 0, duration: 0.5 } as EncodedPacket;
    const call = muxer.addEncodedVideoPacket("t", packet, "m", "extra");
    expect(call).toBeInstanceOf(Promise);
    await expect(call).resolves.toBeUndefined();
    expect(muxed).toEqual([["t", packet, "m", "extra"]]);
  });

  test("a muxer failure stays a rejected promise, as Mediabunny expects", async () => {
    const muxer = {
      addEncodedVideoPacket(): Promise<void> {
        throw new Error("disk full");
      },
    };
    watchEncodedVideo({ _muxer: muxer } as unknown as Output, () => {});
    let call: Promise<void> | undefined;
    expect(() => (call = muxer.addEncodedVideoPacket())).not.toThrow();
    await expect(call).rejects.toThrow("disk full");
  });

  test("says so when this Mediabunny build has no muxer to watch", () => {
    expect(watchEncodedVideo({} as unknown as Output, () => {})).toBe(false);
    expect(watchEncodedVideo({ _muxer: {} } as unknown as Output, () => {})).toBe(false);
  });
});
