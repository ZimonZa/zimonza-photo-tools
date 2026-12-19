import { describe, expect, test } from "vitest";
import { buildSegments } from "@/lib/video/compose-plan";
import { ffmpegEngine, probeWithFfmpeg } from "@/lib/video/engines/ffmpeg";
import type { ComposeClip, EncodeJob } from "@/lib/video/engines/types";
import { ExportCanceledError } from "@/lib/video/errors";
import { renderOverlayFrame } from "@/lib/video/overlay";
import type { TextOverlay, TrimRange } from "@/lib/video/recipe";
import { makeTestClip, type TestClipOptions } from "@/lib/video/test-utils/make-clip";
import { expectPixels, isBlue, isGreen, isRed, isWhite, type Rgb } from "@/lib/video/test-utils/colors";
import { inspectMp4, pixelAt } from "@/lib/video/test-utils/mp4";

const TIMEOUT = 120_000;

function job(partial: Omit<EncodeJob, "signal" | "onProgress" | "edits" | "container" | "timeline"> & Partial<EncodeJob>): EncodeJob {
  return {
    signal: new AbortController().signal,
    onProgress: () => {},
    edits: { rotate: 0, flipH: false, flipV: false, crop: null, fit: null },
    container: "mp4",
    timeline: null,
    ...partial,
  };
}

describe("probeWithFfmpeg", () => {
  test(
    "reads a rotated clip as display size and marks it unreadable by Mediabunny",
    async () => {
      const file = await makeTestClip({ seconds: 1, width: 640, height: 360, audio: true, rotation: 90 });
      const info = await probeWithFfmpeg(file);
      expect(info).toMatchObject({ width: 360, height: 640, rotation: 90, hasAudio: true, readableByMediabunny: false });
      expect(info.durationSec).toBeCloseTo(1, 1);
    },
    TIMEOUT
  );
});

describe("one ffmpeg job at a time", () => {
  test(
    "two probes started together run one after the other, and each reads its own file",
    async () => {
      const a = await makeTestClip({ seconds: 1, width: 640, height: 360, audio: true });
      const b = await makeTestClip({ seconds: 2, width: 320, height: 180, audio: false });
      const [ia, ib] = await Promise.all([probeWithFfmpeg(a), probeWithFfmpeg(b)]);
      expect(ia).toMatchObject({ width: 640, height: 360, hasAudio: true });
      expect(ia.durationSec).toBeCloseTo(1, 1);
      expect(ib).toMatchObject({ width: 320, height: 180, hasAudio: false });
      expect(ib.durationSec).toBeCloseTo(2, 1);
    },
    TIMEOUT
  );

  test(
    "a probe started during an encode waits for it; both succeed",
    async () => {
      const file = await makeTestClip({ seconds: 2, width: 640, height: 360, audio: true });
      const other = await makeTestClip({ seconds: 1, width: 320, height: 180, audio: false });
      const info = await probeWithFfmpeg(file);
      const order: string[] = [];
      const encoding = ffmpegEngine
        .encode(job({ file, info, trim: null, plan: { width: 320, height: 180, videoBps: 300_000, audioBps: 96_000, steppedDown: false } }))
        .then((out) => {
          order.push("encode");
          return out;
        });
      const probing = probeWithFfmpeg(other).then((i) => {
        order.push("probe");
        return i;
      });
      const [out, probed] = await Promise.all([encoding, probing]);
      expect(order).toEqual(["encode", "probe"]);
      expect((await inspectMp4(out)).videoCodec).toBe("avc");
      expect(probed).toMatchObject({ width: 320, height: 180, hasAudio: false });
    },
    TIMEOUT
  );
});

describe("ffmpegEngine.encode", () => {
  test(
    "trims and resizes into H.264 + AAC with moov before mdat",
    async () => {
      const file = await makeTestClip({ seconds: 3, width: 640, height: 360, audio: true });
      const info = await probeWithFfmpeg(file);
      const out = await ffmpegEngine.encode(
        job({
          file,
          info,
          trim: { start: 0.5, end: 2.5 },
          plan: { width: 320, height: 180, videoBps: 400_000, audioBps: 96_000, steppedDown: false },
        })
      );
      const m = await inspectMp4(out);
      expect(m).toMatchObject({ videoCodec: "avc", audioCodec: "aac", width: 320, height: 180, rotation: 0 });
      expect(m.durationSec).toBeGreaterThan(1.85);
      expect(m.durationSec).toBeLessThan(2.15);
      expect(m.boxes.indexOf("moov")).toBeGreaterThanOrEqual(0);
      expect(m.boxes.indexOf("moov")).toBeLessThan(m.boxes.indexOf("mdat"));
    },
    TIMEOUT
  );

  test(
    "a clip without audio produces no audio track",
    async () => {
      const file = await makeTestClip({ seconds: 1, width: 640, height: 360, audio: false });
      const info = await probeWithFfmpeg(file);
      const out = await ffmpegEngine.encode(
        job({ file, info, trim: null, plan: { width: 320, height: 180, videoBps: 300_000, audioBps: 0, steppedDown: false } })
      );
      expect((await inspectMp4(out)).audioCodec).toBeNull();
    },
    TIMEOUT
  );

  test(
    "a rotated clip comes out upright with rotation baked in",
    async () => {
      const file = await makeTestClip({ seconds: 1, width: 640, height: 360, audio: false, rotation: 90 });
      const info = await probeWithFfmpeg(file);
      const out = await ffmpegEngine.encode(
        job({ file, info, trim: null, plan: { width: 180, height: 320, videoBps: 300_000, audioBps: 0, steppedDown: false } })
      );
      expect(await inspectMp4(out)).toMatchObject({ width: 180, height: 320, rotation: 0 });
    },
    TIMEOUT
  );

  test(
    "a failed encode explains why in ffmpeg's own words, and the engine works again afterwards",
    async () => {
      const garbage = new File([crypto.getRandomValues(new Uint8Array(4096))], "broken.mp4");
      const fakeInfo = {
        durationSec: 2,
        startSec: 0,
        width: 320,
        height: 180,
        rotation: 0 as const,
        videoCodec: "h264",
        audioCodec: null,
        hasAudio: false,
        readableByMediabunny: false,
      };
      const plan = { width: 320, height: 180, videoBps: 200_000, audioBps: 0, steppedDown: false };
      await expect(ffmpegEngine.encode(job({ file: garbage, info: fakeInfo, trim: null, plan }))).rejects.toThrow(
        /Invalid data|could not find|moov atom/i
      );

      const good = await makeTestClip({ seconds: 1, width: 320, height: 180, audio: false });
      const out = await ffmpegEngine.encode(job({ file: good, info: await probeWithFfmpeg(good), trim: null, plan }));
      expect((await inspectMp4(out)).videoCodec).toBe("avc");
    },
    TIMEOUT
  );

  test(
    "aborting rejects with ExportCanceledError and the engine works again afterwards",
    async () => {
      const file = await makeTestClip({ seconds: 3, width: 640, height: 360, audio: true, noise: true });
      const info = await probeWithFfmpeg(file);
      const plan = { width: 640, height: 360, videoBps: 800_000, audioBps: 96_000, steppedDown: false };
      const controller = new AbortController();
      const run = ffmpegEngine.encode(
        job({
          file,
          info,
          trim: null,
          plan,
          signal: controller.signal,
          onProgress: (p) => {
            if (p > 0) controller.abort();
          },
        })
      );
      await expect(run).rejects.toBeInstanceOf(ExportCanceledError);

      const small = await makeTestClip({ seconds: 1, width: 320, height: 180, audio: false });
      const again = await ffmpegEngine.encode(
        job({
          file: small,
          info: await probeWithFfmpeg(small),
          trim: null,
          plan: { width: 320, height: 180, videoBps: 200_000, audioBps: 0, steppedDown: false },
        })
      );
      expect((await inspectMp4(again)).videoCodec).toBe("avc");
    },
    TIMEOUT * 2
  );
});

describe("ffmpegEngine applies the edits", () => {
  const NO_EDITS = { rotate: 0, flipH: false, flipV: false, crop: null, fit: null } as const;
  const plan = (width: number, height: number) => ({ width, height, videoBps: 1_000_000, audioBps: 0, steppedDown: false });
  const quadrants = () => makeTestClip({ seconds: 1, width: 640, height: 360, audio: false, pattern: "quadrants" });

  test(
    "rotate + crop selects the region of the rotated picture",
    async () => {
      const file = await quadrants();
      const out = await ffmpegEngine.encode(
        job({
          file,
          info: await probeWithFfmpeg(file),
          trim: null,
          plan: plan(180, 320),
          edits: { ...NO_EDITS, rotate: 90, crop: { left: 0, top: 0, width: 180, height: 320 } },
        })
      );
      expect(await inspectMp4(out)).toMatchObject({ width: 180, height: 320, rotation: 0 });
      // Turned clockwise, the original bottom-left (blue) becomes the top-left.
      const px = await pixelAt(out, 90, 160);
      expect(isBlue(px), `pixel ${px}`).toBe(true);
    },
    TIMEOUT
  );

  test(
    "a clip with its own rotation is cropped in the upright picture",
    async () => {
      // A phone portrait clip stored landscape: upright it is 360x640, blue | red over white | green.
      // Crop the top-right quadrant (red) with no fit.
      const file = await makeTestClip({ seconds: 1, width: 640, height: 360, audio: false, rotation: 90, pattern: "quadrants" });
      const out = await ffmpegEngine.encode(
        job({
          file,
          info: await probeWithFfmpeg(file),
          trim: null,
          plan: plan(180, 320),
          edits: { ...NO_EDITS, crop: { left: 180, top: 0, width: 180, height: 320 } },
        })
      );
      expect(await inspectMp4(out)).toMatchObject({ width: 180, height: 320, rotation: 0 });
      await expectPixels(out, [
        [90, 160, isRed],
        [20, 20, isRed],
        [160, 300, isRed],
      ]);
    },
    TIMEOUT
  );

  test(
    "blurred background: whole picture visible, no black bars",
    async () => {
      const file = await makeTestClip({ seconds: 1, width: 640, height: 360, audio: false, pattern: "solid-red" });
      const out = await ffmpegEngine.encode(
        job({ file, info: await probeWithFfmpeg(file), trim: null, plan: plan(360, 640), edits: { ...NO_EDITS, fit: "blur" } })
      );
      expect(await inspectMp4(out)).toMatchObject({ width: 360, height: 640, rotation: 0 });
      const centre = await pixelAt(out, 180, 320);
      expect(isRed(centre), `pixel ${centre}`).toBe(true);
      const corner = await pixelAt(out, 10, 10);
      expect(corner[0], `pixel ${corner}`).toBeGreaterThan(100); // blurred red, not black
      expect(corner[0], `pixel ${corner} vs centre ${centre}`).toBeLessThan(centre[0] - 20); // darkened
    },
    TIMEOUT
  );

  test(
    "crop-to-fill keeps the centre",
    async () => {
      const file = await quadrants();
      const out = await ffmpegEngine.encode(
        job({
          file,
          info: await probeWithFfmpeg(file),
          trim: null,
          plan: plan(120, 360),
          edits: { ...NO_EDITS, crop: { left: 0, top: 0, width: 480, height: 360 }, fit: "cover" },
        })
      );
      await expectPixels(out, [[100, 90, isRed]]);
    },
    TIMEOUT
  );

  test(
    "vertical flip",
    async () => {
      const file = await quadrants();
      const out = await ffmpegEngine.encode(
        job({ file, info: await probeWithFfmpeg(file), trim: null, plan: plan(640, 360), edits: { ...NO_EDITS, flipV: true } })
      );
      await expectPixels(out, [
        [80, 45, isBlue],
        [560, 45, isWhite],
        [560, 315, isGreen],
      ]);
    },
    TIMEOUT
  );

  test(
    "WebM output is VP9 + Opus",
    async () => {
      const file = await makeTestClip({ seconds: 1, width: 640, height: 360, audio: true });
      const out = await ffmpegEngine.encode(
        job({
          file,
          info: await probeWithFfmpeg(file),
          trim: null,
          plan: { width: 320, height: 180, videoBps: 400_000, audioBps: 96_000, steppedDown: false },
          container: "webm",
        })
      );
      expect(out.type).toBe("video/webm");
      expect(await inspectMp4(out)).toMatchObject({ videoCodec: "vp9", audioCodec: "opus", width: 320, height: 180 });
    },
    TIMEOUT
  );
});

describe("ffmpegEngine timeline", () => {
  const W = 160;
  const H = 120;
  const PLAN = { width: W, height: H, videoBps: 300_000, audioBps: 96_000, steppedDown: false };

  /** A tiny test clip (video only unless asked), probed by the backup reader. */
  async function clip(o: Partial<TestClipOptions> & { seconds: number }): Promise<ComposeClip> {
    const file = await makeTestClip({ width: W, height: H, audio: false, ...o });
    return { file, info: await probeWithFfmpeg(file), crop: null, fit: null };
  }

  interface Options {
    trims?: (TrimRange | null)[];
    speed?: number;
    reverse?: boolean;
    window?: TrimRange;
    volume?: number;
    fadeInSec?: number;
    fadeOutSec?: number;
    text?: TextOverlay | null;
  }
  /** A job like the orchestrator will build: segments from `buildSegments`, the window defaulting to all of it. */
  function timelineJob(clips: ComposeClip[], o: Options = {}): EncodeJob {
    const ranges = clips.map((c, i) => o.trims?.[i] ?? { start: 0, end: c.info.durationSec });
    const segments = buildSegments(ranges, o.speed ?? 1, o.reverse ?? false, 1);
    const totalSec = segments[segments.length - 1].outEnd;
    return job({
      file: clips[0].file,
      info: clips[0].info,
      trim: null,
      plan: PLAN,
      timeline: {
        clips,
        segments,
        totalSec,
        window: o.window ?? { start: 0, end: totalSec },
        volume: o.volume ?? 1,
        fadeInSec: o.fadeInSec ?? 0,
        fadeOutSec: o.fadeOutSec ?? 0,
        text: o.text ?? null,
        watermark: null,
      },
    });
  }

  async function expectPixel(out: Blob, atSec: number, is: (p: Rgb) => boolean, x = W / 2, y = H / 2) {
    const px = await pixelAt(out, x, y, atSec);
    expect(is(px), `${is.name} at (${x},${y}) ${atSec}s: ${px}`).toBe(true);
  }

  test(
    "backup merge plays both clips",
    async () => {
      // Clip 1 has sound, clip 2 (the blue second half of a 2 s clip) has none: it gets silence.
      const red = await clip({ seconds: 1, pattern: "solid-red", audio: true });
      const halves = await clip({ seconds: 2, pattern: "halves" });
      const out = await ffmpegEngine.encode(timelineJob([red, halves], { trims: [null, { start: 1, end: 2 }] }));
      const m = await inspectMp4(out);
      expect(m).toMatchObject({ videoCodec: "avc", audioCodec: "aac", width: W, height: H, rotation: 0 });
      expect(m.durationSec).toBeGreaterThan(1.9);
      expect(m.durationSec).toBeLessThan(2.1);
      await expectPixel(out, 0.5, isRed);
      await expectPixel(out, 1.5, isBlue);
    },
    TIMEOUT
  );

  test(
    "backup speed 2 halves the length",
    async () => {
      const halves = await clip({ seconds: 2, pattern: "halves", audio: true });
      const out = await ffmpegEngine.encode(timelineJob([halves], { speed: 2 }));
      const m = await inspectMp4(out);
      expect(m.audioCodec).toBe("aac");
      expect(m.durationSec).toBeGreaterThan(0.9);
      expect(m.durationSec).toBeLessThan(1.1);
      expect(Math.abs(m.videoFrames - 30)).toBeLessThanOrEqual(2);
      await expectPixel(out, 0.25, isRed);
      await expectPixel(out, 0.75, isBlue);
    },
    TIMEOUT
  );

  test(
    "backup reverse flips the order",
    async () => {
      const halves = await clip({ seconds: 2, pattern: "halves", audio: true });
      const out = await ffmpegEngine.encode(timelineJob([halves], { reverse: true }));
      const m = await inspectMp4(out);
      expect(m.audioCodec).toBe("aac");
      expect(m.durationSec).toBeGreaterThan(1.9);
      expect(m.durationSec).toBeLessThan(2.1);
      expect(Math.abs(m.videoFrames - 60)).toBeLessThanOrEqual(2);
      await expectPixel(out, 0.3, isBlue);
      await expectPixel(out, 1.7, isRed);
    },
    TIMEOUT
  );

  test(
    "backup overlay and fade",
    async () => {
      const red = await clip({ seconds: 2, pattern: "solid-red", audio: true });
      const text: TextOverlay = { text: "Hi", sizePct: 20, color: "#ffffff", box: true, position: { anchor: "bottom" } };
      const out = await ffmpegEngine.encode(timelineJob([red], { fadeInSec: 0.5, fadeOutSec: 0.5, volume: 2, text }));
      expect((await inspectMp4(out)).audioCodec).toBe("aac");

      // A pixel inside the text box but outside the letters: its padding, just in from the corner.
      const overlay = await renderOverlayFrame(text, null, PLAN);
      const ctx = overlay?.getContext("2d");
      if (!ctx) throw new Error("no overlay");
      const { data } = ctx.getImageData(0, 0, W, H);
      let top = H;
      let left = W;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] === 0) continue;
        const p = (i - 3) / 4;
        top = Math.min(top, Math.floor(p / W));
        left = Math.min(left, p % W);
      }
      expect(top).toBeGreaterThan(H / 2); // anchored at the bottom
      // The box is 55 % black over the red picture.
      const isBox = ([r, g, b]: Rgb) => r > 80 && r < 150 && g < 50 && b < 50;
      const isDark = (p: Rgb) => p.every((c) => c < 40);

      await expectPixel(out, 0.02, isDark); // the first frame is black
      await expectPixel(out, 1, isBox, left + 3, top + 3);
      await expectPixel(out, 1, isRed, W / 2, 20);
      await expectPixel(out, 1.98, isDark); // and the last fades out

      // The second half of the output as its own part: a 1.5 s fade-in is two thirds done where it starts.
      const part = await ffmpegEngine.encode(timelineJob([red], { fadeInSec: 1.5, window: { start: 1, end: 2 } }));
      expect((await inspectMp4(part)).durationSec).toBeCloseTo(1, 1);
      const isTwoThirds = ([r, g, b]: Rgb) => r > 120 && r < 215 && g < 50 && b < 50;
      const isFull = ([r, g, b]: Rgb) => r > 235 && g < 50 && b < 50;
      await expectPixel(part, 0.02, isTwoThirds);
      await expectPixel(part, 0.8, isFull);
    },
    TIMEOUT
  );

  test(
    "a re-timed blur piece keeps every output frame",
    async () => {
      // A square 30 fps clip blurred into 320x240 (the blur needs a short side of 160 or more). Its 2 s play
      // in 1 s at 2x (30 frames) and in 4 s at 0.5x (120), reversed or not, the last source frame included.
      const file = await makeTestClip({ seconds: 2, width: 480, height: 480, audio: true });
      const square: ComposeClip = { file, info: await probeWithFfmpeg(file), crop: null, fit: "blur" };
      for (const [speed, frames] of [[2, 30], [0.5, 120]] as const) {
        for (const reverse of [false, true]) {
          const t = timelineJob([square], { speed, reverse });
          const out = await ffmpegEngine.encode({ ...t, plan: { ...PLAN, width: 320, height: 240 } });
          const m = await inspectMp4(out);
          expect(m).toMatchObject({ width: 320, height: 240, audioCodec: "aac" });
          expect(m.videoFrames, `speed ${speed} reverse ${reverse}`).toBe(frames);
        }
      }
    },
    TIMEOUT
  );

  test(
    "probe aborted while running frees the queue",
    async () => {
      const file = await makeTestClip({ seconds: 1, width: W, height: H, audio: true });
      // Warms the shared instance, so the next probe starts at once.
      const info = await probeWithFfmpeg(file);
      const plan = { ...PLAN, audioBps: 0 };
      const order: string[] = [];

      const running = new AbortController();
      const probing = probeWithFfmpeg(file, undefined, running.signal);
      // Queued behind the probe, and a second probe queued behind that.
      const encoding = ffmpegEngine.encode(job({ file, info, trim: null, plan })).then((out) => {
        order.push("encode");
        return out;
      });
      const queued = new AbortController();
      const waiting = probeWithFfmpeg(file, undefined, queued.signal).catch((e: unknown) => {
        order.push("queued probe");
        throw e;
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      running.abort();
      queued.abort();

      await expect(probing).rejects.toBeInstanceOf(ExportCanceledError);
      await expect(waiting).rejects.toBeInstanceOf(ExportCanceledError);
      expect((await inspectMp4(await encoding)).videoCodec).toBe("avc");
      // The queued probe stopped at once, before the encode ahead of it finished.
      expect(order).toEqual(["queued probe", "encode"]);

      const aborted = new AbortController();
      aborted.abort();
      await expect(probeWithFfmpeg(file, undefined, aborted.signal)).rejects.toBeInstanceOf(ExportCanceledError);
    },
    TIMEOUT
  );
});

describe("ffmpeg engine download", () => {
  test(
    "a probe and two WebM encodes (each on a fresh instance) download the engine at most once",
    async () => {
      let downloads = 0;
      let lastLoaded = Infinity;
      const onEngineDownload = (loaded: number) => {
        // Each download reports from its first chunk up; a drop means a new one started.
        if (loaded <= lastLoaded) downloads++;
        lastLoaded = loaded;
      };
      const file = await makeTestClip({ seconds: 1, width: 320, height: 180, audio: true });
      const info = await probeWithFfmpeg(file, onEngineDownload);
      const plan = { width: 320, height: 180, videoBps: 300_000, audioBps: 96_000, steppedDown: false };
      for (let pass = 1; pass <= 2; pass++) {
        const out = await ffmpegEngine.encode(job({ file, info, trim: null, plan, container: "webm", onEngineDownload }));
        expect(await inspectMp4(out), `pass ${pass}`).toMatchObject({ videoCodec: "vp9", audioCodec: "opus" });
      }
      expect(downloads).toBeLessThanOrEqual(1);
    },
    TIMEOUT * 2
  );
});
