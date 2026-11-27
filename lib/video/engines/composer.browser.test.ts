import { describe, expect, test } from "vitest";
import { buildSegments } from "@/lib/video/compose-plan";
import { encodeTimeline, PieceSound, reverseWindowFrames, type Planes, type WriteSound } from "@/lib/video/engines/composer";
import type { ComposeClip, EncodeJob, TimelineJob } from "@/lib/video/engines/types";
import { probeWithMediabunny, webcodecsEngine } from "@/lib/video/engines/webcodecs";
import { ExportCanceledError, InvalidEditError } from "@/lib/video/errors";
import type { CropRect, FitMode, FrameEdits } from "@/lib/video/frame";
import { renderOverlayFrame } from "@/lib/video/overlay";
import type { Container, ImageOverlay, TextOverlay, TrimRange } from "@/lib/video/recipe";
import { analyzeAudio } from "@/lib/video/test-utils/audio";
import { isBlue, isGreen, isRed, isWhite, type Rgb } from "@/lib/video/test-utils/colors";
import { makeTestClip, type TestClipOptions } from "@/lib/video/test-utils/make-clip";
import { inspectMp4, pixelAt } from "@/lib/video/test-utils/mp4";

const W = 320;
const H = 240;
const NO_EDITS: FrameEdits = { rotate: 0, flipH: false, flipV: false, crop: null, fit: null };
const PLAN = { width: W, height: H, videoBps: 500_000, audioBps: 0, steppedDown: false };
const AUDIO_PLAN = { ...PLAN, audioBps: 128_000 };

type ClipOptions = Partial<TestClipOptions> & { seconds: number };

/** A probed test clip (320×240, video only unless asked) with its own crop and fit. */
async function clip(o: ClipOptions, frame: { fit?: FitMode | null; crop?: CropRect | null } = {}): Promise<ComposeClip> {
  const file = await makeTestClip({ width: W, height: H, audio: false, ...o });
  return { file, info: await probeWithMediabunny(file), crop: frame.crop ?? null, fit: frame.fit ?? null };
}

interface TimelineOptions {
  /** Per-clip source ranges; null or missing = the whole clip. */
  trims?: (TrimRange | null)[];
  speed?: number;
  reverse?: boolean;
  loop?: number;
  window?: TrimRange;
  volume?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  text?: TextOverlay | null;
  watermark?: ImageOverlay | null;
  plan?: EncodeJob["plan"];
  edits?: FrameEdits;
  container?: Container;
  signal?: AbortSignal;
  onProgress?: (p: number) => void;
}

/** A job like the orchestrator will build: segments from `buildSegments`, the window defaulting to all of it. */
function timelineJob(clips: ComposeClip[], o: TimelineOptions = {}): EncodeJob & { timeline: TimelineJob } {
  const ranges = clips.map((c, i) => o.trims?.[i] ?? { start: 0, end: c.info.durationSec });
  const segments = buildSegments(ranges, o.speed ?? 1, o.reverse ?? false, o.loop ?? 1);
  const totalSec = segments[segments.length - 1].outEnd;
  return {
    file: clips[0].file,
    info: clips[0].info,
    trim: null,
    plan: o.plan ?? PLAN,
    edits: o.edits ?? NO_EDITS,
    container: o.container ?? "mp4",
    signal: o.signal ?? new AbortController().signal,
    onProgress: o.onProgress ?? (() => {}),
    timeline: {
      clips,
      segments,
      totalSec,
      window: o.window ?? { start: 0, end: totalSec },
      volume: o.volume ?? 1,
      fadeInSec: o.fadeInSec ?? 0,
      fadeOutSec: o.fadeOutSec ?? 0,
      text: o.text ?? null,
      watermark: o.watermark ?? null,
    },
  };
}

async function expectPixel(out: Blob, x: number, y: number, atSec: number, is: (p: Rgb) => boolean, label = "") {
  const px = await pixelAt(out, x, y, atSec);
  expect(is(px), `${label}${is.name} at (${x},${y}) ${atSec}s: ${px}`).toBe(true);
}

/** A clip with a sine tone at 0.3 peak (440 Hz unless asked). */
const toneClip = (seconds: number, o: Partial<TestClipOptions> = {}) => clip({ seconds, audio: true, ...o });
/** 440 Hz for the first half of a 4 s clip, 880 Hz for the second. */
const twoTones = () =>
  toneClip(4, {
    tones: [
      { hz: 440, untilSec: 2 },
      { hz: 880, untilSec: 4 },
    ],
  });

/**
 * Over `[fromSec, toSec)` the file's sound is a clean tone at `hz` (within 3 %): unbroken by clicks, gaps
 * or blocks played the wrong way round (measured clean: purity 0.9999+; blocks of a reverse left forwards: 0.48).
 */
async function expectTone(blob: Blob, fromSec: number, toSec: number, hz: number, label = "") {
  const { dominantHz, purity } = await analyzeAudio(blob, { fromSec, toSec });
  const at = `${label}${fromSec}-${toSec}s: ${dominantHz.toFixed(1)} Hz, purity ${purity.toFixed(3)}, want ${hz} Hz`;
  expect(Math.abs(dominantHz - hz), at).toBeLessThanOrEqual(hz * 0.03);
  expect(purity, at).toBeGreaterThan(0.95);
}

const rmsOf = async (blob: Blob, fromSec: number, toSec: number) => (await analyzeAudio(blob, { fromSec, toSec })).rms;

const isDark = (p: Rgb) => p.every((c) => c < 40);
const notBlack = (p: Rgb) => Math.max(...p) > 80;

describe("encodeTimeline", () => {
  test("merge plays clip 1 then clip 2 at one size", async () => {
    const red = await clip({ seconds: 2, pattern: "solid-red" });
    // Clip 2 is the blue second half of a 4 s clip, so its trim starts mid-file.
    const halves = await clip({ seconds: 4, pattern: "halves" });
    // Through the fast engine: a job with a timeline goes to the composer.
    const out = await webcodecsEngine.encode(timelineJob([red, halves], { trims: [null, { start: 2, end: 4 }] }));
    const m = await inspectMp4(out);
    expect(m).toMatchObject({ videoCodec: "avc", audioCodec: null, width: W, height: H, rotation: 0 });
    expect(m.durationSec).toBeGreaterThan(3.9);
    expect(m.durationSec).toBeLessThan(4.1);
    await expectPixel(out, 160, 120, 0.5, isRed);
    await expectPixel(out, 160, 120, 3, isBlue);
  });

  test("a merge at normal speed keeps each clip's own frame timing", async () => {
    const thirty = await clip({ seconds: 1 });
    const sixty = await clip({ seconds: 1, fps: 60 });
    const m = await inspectMp4(await encodeTimeline(timelineJob([thirty, sixty])));
    expect(m.videoFrames).toBe(30 + 60);
    expect(m.durationSec).toBeCloseTo(2, 1);
  });

  // Clip 2 is stored turned (rotation 90). Upright it reads blue | red over white | green, which must
  // survive each way of fitting it: as is (same shape), cropped to fill, and over a blurred background.
  test.each([
    { fit: null, coded: { width: 240, height: 320 } },
    { fit: "cover" as const, coded: { width: 320, height: 240 } },
    { fit: "blur" as const, coded: { width: 320, height: 240 } },
  ])("merge keeps every clip upright ($fit fit)", async ({ fit, coded }) => {
    const first = await clip({ seconds: 1, pattern: "quadrants" });
    const turned = await clip({ seconds: 1, ...coded, rotation: 90, pattern: "quadrants" }, { fit });
    const out = await encodeTimeline(timelineJob([first, turned]));
    expect(await inspectMp4(out)).toMatchObject({ width: W, height: H, rotation: 0 });
    await expectPixel(out, 80, 60, 0.5, isRed);
    await expectPixel(out, 240, 60, 0.5, isGreen);
    await expectPixel(out, 115, 60, 1.5, isBlue);
    await expectPixel(out, 205, 60, 1.5, isRed);
    await expectPixel(out, 115, 180, 1.5, isWhite);
    await expectPixel(out, 205, 180, 1.5, isGreen);
  });

  test("the user's flip applies to every clip, on top of each clip's own rotation", async () => {
    const first = await clip({ seconds: 1, pattern: "quadrants" });
    const turned = await clip({ seconds: 1, width: 240, height: 320, rotation: 90, pattern: "quadrants" });
    const out = await encodeTimeline(timelineJob([first, turned], { edits: { ...NO_EDITS, flipV: true } }));
    // Clip 1 flipped top to bottom: blue | white over red | green.
    await expectPixel(out, 80, 60, 0.5, isBlue);
    await expectPixel(out, 240, 60, 0.5, isWhite);
    await expectPixel(out, 80, 180, 0.5, isRed);
    // Clip 2 upright is blue | red over white | green; flipped: white | green over blue | red.
    await expectPixel(out, 80, 60, 1.5, isWhite);
    await expectPixel(out, 240, 60, 1.5, isGreen);
    await expectPixel(out, 80, 180, 1.5, isBlue);
    await expectPixel(out, 240, 180, 1.5, isRed);
  });

  // A mirrored file (a selfie camera's) must keep its own flip, combined with its turn and the user's
  // edits exactly as the plain Conversion path does. Corners: top-left, top-right, bottom-left, bottom-right.
  test.each([
    { name: "mirrored", rotation: 0 as const, rotate: 0 as const, size: [W, H], shows: [isGreen, isRed, isWhite, isBlue] },
    { name: "turned and mirrored", rotation: 90 as const, rotate: 0 as const, size: [H, W], shows: [isRed, isBlue, isGreen, isWhite] },
    {
      name: "turned, mirrored and turned back by the user",
      rotation: 90 as const,
      rotate: 90 as const,
      size: [W, H],
      shows: [isGreen, isRed, isWhite, isBlue],
    },
  ])("a $name file keeps its own flip, as on the plain path", async ({ rotation, rotate, size, shows }) => {
    const file = await makeTestClip({ seconds: 1, width: W, height: H, audio: false, rotation, flip: true, pattern: "quadrants" });
    const mirrored: ComposeClip = { file, info: await probeWithMediabunny(file), crop: null, fit: null };
    const [width, height] = size;
    const o = { plan: { ...PLAN, width, height }, edits: { ...NO_EDITS, rotate } };
    const composed = await encodeTimeline(timelineJob([mirrored], o));
    const plain = await webcodecsEngine.encode({ ...timelineJob([mirrored], o), timeline: null });
    const corners = [
      [width / 4, height / 4],
      [(3 * width) / 4, height / 4],
      [width / 4, (3 * height) / 4],
      [(3 * width) / 4, (3 * height) / 4],
    ];
    for (let i = 0; i < corners.length; i++) {
      const [x, y] = corners[i];
      await expectPixel(plain, x, y, 0.5, shows[i], "plain path: ");
      await expectPixel(composed, x, y, 0.5, shows[i], "composer: ");
    }
  });

  test.each([
    // The green top-right quadrant: the frame's shape, so it fills the frame.
    { fit: null, crop: { left: 160, top: 0, width: 160, height: 120 } },
    // The left half, red over blue: portrait, so it sits whole in columns 80-240 over its blurred copy.
    { fit: "blur" as const, crop: { left: 0, top: 0, width: 160, height: 240 } },
  ])("each clip keeps its own crop ($fit fit)", async ({ fit, crop }) => {
    const whole = await clip({ seconds: 1, pattern: "quadrants" });
    const cropped = await clip({ seconds: 1, pattern: "quadrants" }, { fit, crop });
    const out = await encodeTimeline(timelineJob([whole, cropped]));
    await expectPixel(out, 80, 60, 0.5, isRed);
    await expectPixel(out, 240, 180, 0.5, isWhite);
    if (fit === null) {
      for (const [x, y] of [
        [80, 60],
        [240, 60],
        [80, 180],
        [240, 180],
      ]) {
        await expectPixel(out, x, y, 1.5, isGreen);
      }
    } else {
      await expectPixel(out, 160, 60, 1.5, isRed);
      await expectPixel(out, 160, 180, 1.5, isBlue);
      const picture = await pixelAt(out, 160, 60, 1.5);
      const beside = await pixelAt(out, 20, 60, 1.5);
      expect(notBlack(beside) && beside[0] < picture[0] - 20, `background ${beside} vs picture ${picture}`).toBe(true);
    }
  });

  test("blur-fit merge shows the whole other-shaped clip", async () => {
    // A 1080×1920-shaped frame, small: a landscape and a 3:4 portrait clip both get the blurred background.
    const plan = { ...PLAN, width: 180, height: 320 };
    const landscape = await clip({ seconds: 1, pattern: "solid-red" }, { fit: "blur" });
    const portrait = await clip({ seconds: 2, width: 240, height: 320, pattern: "halves" }, { fit: "blur" });
    const out = await encodeTimeline(timelineJob([landscape, portrait], { plan, trims: [null, { start: 1, end: 2 }] }));
    expect(await inspectMp4(out)).toMatchObject({ width: 180, height: 320, rotation: 0 });
    // Landscape: 180×135 in rows 92-228, blurred red above and below.
    const centre = await pixelAt(out, 90, 160, 0.5);
    expect(isRed(centre), `centre ${centre}`).toBe(true);
    const above = await pixelAt(out, 90, 20, 0.5);
    expect(above[0], `background ${above}`).toBeGreaterThan(100);
    expect(above[0], `background ${above} vs centre ${centre}`).toBeLessThan(centre[0] - 20);
    // Portrait: 180×240 in rows 40-280, blurred blue at the top and bottom edges.
    await expectPixel(out, 90, 160, 1.5, isBlue);
    for (const y of [10, 310]) {
      const edge = await pixelAt(out, 90, y, 1.5);
      expect(notBlack(edge) && edge[2] > edge[0], `edge ${edge}`).toBe(true);
    }
  });

  test("speed 2 halves the length; speed changes output frame rate to 30 fps", async () => {
    const halves = (seconds: number, fps = 30) => clip({ seconds, fps, pattern: "halves" });

    const fast = await encodeTimeline(timelineJob([await halves(4)], { speed: 2 }));
    const f = await inspectMp4(fast);
    expect(f.durationSec).toBeCloseTo(2, 1);
    expect(Math.abs(f.videoFrames - 60)).toBeLessThanOrEqual(2);
    await expectPixel(fast, 160, 120, 0.5, isRed); // source 1 s
    await expectPixel(fast, 160, 120, 1.5, isBlue); // source 3 s

    const sixty = await encodeTimeline(timelineJob([await halves(2, 60)], { speed: 4 }));
    const s = await inspectMp4(sixty);
    expect(s.durationSec).toBeCloseTo(0.5, 1);
    expect(Math.abs(s.videoFrames - 15)).toBeLessThanOrEqual(1);
    await expectPixel(sixty, 160, 120, 0.1, isRed); // source 0.4 s
    await expectPixel(sixty, 160, 120, 0.4, isBlue); // source 1.6 s

    const slow = await encodeTimeline(timelineJob([await halves(2)], { speed: 0.25 }));
    const l = await inspectMp4(slow);
    expect(l.durationSec).toBeGreaterThan(7.9);
    expect(l.durationSec).toBeLessThan(8.1);
    expect(Math.abs(l.videoFrames - 240)).toBeLessThanOrEqual(2);
    await expectPixel(slow, 160, 120, 3, isRed); // source 0.75 s
    await expectPixel(slow, 160, 120, 5, isBlue); // source 1.25 s
  });

  test("reverse a long-GOP clip", async () => {
    // One key frame every 5 s, so most frames can only be decoded by running forward from 0 s.
    const halves = await clip({ seconds: 6, pattern: "halves", keyFrameIntervalSec: 5 });
    // 320×240 canvases: the 160 MB budget allows 520, so the window is the 90-frame cap (two groups here).
    expect(reverseWindowFrames(W, H)).toBe(90);
    const out = await encodeTimeline(timelineJob([halves], { reverse: true }));
    const m = await inspectMp4(out);
    expect(m.durationSec).toBeGreaterThan(5.9);
    expect(m.durationSec).toBeLessThan(6.1);
    expect(Math.abs(m.videoFrames - 180)).toBeLessThanOrEqual(2);
    await expectPixel(out, 160, 120, 0.5, isBlue);
    await expectPixel(out, 160, 120, 2.9, isBlue); // end of the first group: source 3.1 s
    await expectPixel(out, 160, 120, 3.1, isRed); // start of the second group: source 2.9 s
    await expectPixel(out, 160, 120, 5.5, isRed);

    // Here the colour changes inside the first group (output 0-3 s), so the group must play backwards too.
    const short = await clip({ seconds: 4, pattern: "halves", keyFrameIntervalSec: 5 });
    const back = await encodeTimeline(timelineJob([short], { reverse: true }));
    await expectPixel(back, 160, 120, 0.5, isBlue);
    await expectPixel(back, 160, 120, 1.5, isBlue);
    await expectPixel(back, 160, 120, 2.5, isRed);
    await expectPixel(back, 160, 120, 3.5, isRed);
  });

  test("the reverse window keeps decoded canvases within budget", () => {
    expect(reverseWindowFrames(1080, 1920)).toBe(19); // a phone clip's 8.3 MB canvases
    expect(reverseWindowFrames(3840, 2160)).toBe(4); // never fewer than 4
    expect(reverseWindowFrames(160, 120)).toBe(90); // never more than 90
  });

  test("reverse of a merge plays the last clip first, each backwards", async () => {
    const halves = await clip({ seconds: 2, pattern: "halves" });
    const red = await clip({ seconds: 1, pattern: "solid-red" });
    const out = await encodeTimeline(timelineJob([halves, red], { reverse: true }));
    const m = await inspectMp4(out);
    expect(m.durationSec).toBeGreaterThan(2.9);
    expect(m.durationSec).toBeLessThan(3.1);
    expect(Math.abs(m.videoFrames - 90)).toBeLessThanOrEqual(2);
    await expectPixel(out, 160, 120, 0.5, isRed); // clip 2
    await expectPixel(out, 160, 120, 1.5, isBlue); // clip 1's end first
    await expectPixel(out, 160, 120, 2.5, isRed); // clip 1's start last
  });

  test("loop 3 repeats the whole sequence", async () => {
    const halves = await clip({ seconds: 2, pattern: "halves" });
    const out = await encodeTimeline(timelineJob([halves], { loop: 3 }));
    const m = await inspectMp4(out);
    expect(m.durationSec).toBeGreaterThan(5.9);
    expect(m.durationSec).toBeLessThan(6.1);
    expect(m.videoFrames).toBe(180);
    await expectPixel(out, 160, 120, 1.5, isBlue);
    await expectPixel(out, 160, 120, 2.5, isRed);
    await expectPixel(out, 160, 120, 5.5, isBlue);
  });

  test("fade starts black and the overlay is on every frame", async () => {
    const red = await clip({ seconds: 4, pattern: "solid-red" });
    const text: TextOverlay = { text: "Hello", sizePct: 10, color: "#ffffff", box: true, position: { anchor: "bottom" } };
    const out = await encodeTimeline(timelineJob([red], { fadeInSec: 1, fadeOutSec: 1, text }));

    // Find a pixel inside the text box but outside the letters: its padding, just in from the corner.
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
    const [bx, by] = [left + 3, top + 3];
    // The box is 55 % black over the red picture.
    const isBox = ([r, g, b]: Rgb) => r > 80 && r < 150 && g < 50 && b < 50;

    await expectPixel(out, 160, 120, 0.02, isDark); // the first frame is black
    await expectPixel(out, bx, by, 0.02, isDark);
    await expectPixel(out, 160, 60, 2, isRed);
    for (const at of [1.2, 2, 2.9]) await expectPixel(out, bx, by, at, isBox);
    await expectPixel(out, 160, 120, 3.98, isDark); // and the last fades out
  });

  test("a window renders only that part of the output", async () => {
    const halves = await clip({ seconds: 4, pattern: "halves" });
    const out = await encodeTimeline(timelineJob([halves], { window: { start: 2, end: 4 } }));
    const m = await inspectMp4(out);
    expect(m.durationSec).toBeGreaterThan(1.9);
    expect(m.durationSec).toBeLessThan(2.1);
    expect(m.videoFrames).toBe(60);
    await expectPixel(out, 160, 120, 0.2, isBlue);

    // At speed 2 the same clip lasts 2 s; its second second is the blue half.
    const fast = await encodeTimeline(timelineJob([halves], { speed: 2, window: { start: 1, end: 2 } }));
    const f = await inspectMp4(fast);
    expect(f.durationSec).toBeCloseTo(1, 1);
    expect(Math.abs(f.videoFrames - 30)).toBeLessThanOrEqual(1);
    await expectPixel(fast, 160, 120, 0.2, isBlue);

    // A window starting between two steps of the 30 fps grid still has a picture from its first instant.
    const offGrid = await encodeTimeline(timelineJob([halves], { speed: 2, window: { start: 1.01, end: 2 } }));
    await expectPixel(offGrid, 160, 120, 0, isBlue);

    // A window ending between two grid steps: the last frame stops there instead of running 1/30 s past it.
    const ragged = await inspectMp4(await encodeTimeline(timelineJob([halves], { speed: 2, window: { start: 1, end: 1.51 } })));
    expect(ragged.durationSec).toBeGreaterThan(0.505);
    expect(ragged.durationSec).toBeLessThan(0.515);
  });

  test("the window's sound is the clip's sound, in MP4 and WebM", async () => {
    const tone = await toneClip(3);
    const plan = { ...PLAN, audioBps: 96_000 };
    const mp4 = await encodeTimeline(timelineJob([tone], { plan, window: { start: 0.5, end: 2.5 } }));
    const m = await inspectMp4(mp4);
    expect(m).toMatchObject({ videoCodec: "avc", audioCodec: "aac" });
    expect(m.audioDurationSec).toBeGreaterThan(1.9);
    expect(m.audioDurationSec).toBeLessThan(2.1);
    expect(await rmsOf(mp4, 0.1, 1.9)).toBeGreaterThan(0.15); // the tone's RMS is 0.21
    await expectTone(mp4, 0.1, 1.9, 440);

    const webm = await encodeTimeline(timelineJob([tone], { plan, container: "webm" }));
    expect(webm.type).toBe("video/webm");
    expect(await inspectMp4(webm)).toMatchObject({ videoCodec: "vp9", audioCodec: "opus", width: W, height: H });
    expect(await rmsOf(webm, 0.1, 2.9)).toBeGreaterThan(0.15);
    await expectTone(webm, 0.1, 2.9, 440);
  });

  test("speed 2 keeps the tone's pitch", async () => {
    const tone = await toneClip(4);
    await expectTone(tone.file, 0.2, 3.8, 440, "source: ");
    const fast = await encodeTimeline(timelineJob([tone], { speed: 2, plan: AUDIO_PLAN }));
    const f = await analyzeAudio(fast);
    expect(f.durationSec).toBeGreaterThan(1.9);
    expect(f.durationSec).toBeLessThan(2.1);
    await expectTone(fast, 0.1, 1.9, 440, "speed 2: ");

    // The sound keeps pace with the picture: the source's second half (880 Hz) is the output's second second.
    const paced = await encodeTimeline(timelineJob([await twoTones()], { speed: 2, plan: AUDIO_PLAN }));
    await expectTone(paced, 0.1, 0.9, 440, "speed 2, two tones: ");
    await expectTone(paced, 1.1, 1.9, 880, "speed 2, two tones: ");

    // Slowed down too: 2 s at speed 0.5 lasts 4 s, still at 440 Hz.
    const slow = await encodeTimeline(timelineJob([await toneClip(2)], { speed: 0.5, plan: AUDIO_PLAN }));
    const s = await analyzeAudio(slow);
    expect(s.durationSec).toBeGreaterThan(3.9);
    expect(s.durationSec).toBeLessThan(4.1);
    await expectTone(slow, 0.2, 3.8, 440, "speed 0.5: ");
    expect(await rmsOf(slow, 3.5, 3.9)).toBeGreaterThan(0.15); // no dropout before the end
  });

  test("merge with a silent clip keeps audio and video the same length", async () => {
    const tone = await toneClip(2);
    const silent = await clip({ seconds: 2 });
    const out = await encodeTimeline(timelineJob([tone, silent], { plan: AUDIO_PLAN }));
    const m = await inspectMp4(out);
    const a = await analyzeAudio(out);
    expect(m.videoDurationSec).toBeCloseTo(4, 1);
    expect(Math.abs(a.durationSec - (m.videoDurationSec ?? 0)), `audio ${a.durationSec} s, video ${m.videoDurationSec} s`).toBeLessThan(0.1);
    expect(await rmsOf(out, 0.1, 1.9)).toBeGreaterThan(0.15);
    expect(await rmsOf(out, 2, 4)).toBeLessThan(0.01);
  });

  test("every clip's sound is normalised to 48 kHz stereo", async () => {
    const mono = await toneClip(2, { audioSampleRate: 44_100, audioChannels: 1 });
    expect(await analyzeAudio(mono.file)).toMatchObject({ sampleRate: 44_100, channels: 1 });
    const stereo = await toneClip(2, { toneHz: 880 });
    const out = await encodeTimeline(timelineJob([mono, stereo], { plan: AUDIO_PLAN }));
    const a = await analyzeAudio(out);
    expect(a).toMatchObject({ sampleRate: 48_000, channels: 2 });
    expect(a.durationSec).toBeGreaterThan(3.9);
    expect(a.durationSec).toBeLessThan(4.1);
    await expectTone(out, 0.2, 1.8, 440, "44.1 kHz mono clip: ");
    await expectTone(out, 2.2, 3.8, 880, "48 kHz stereo clip: ");
    // The mono clip plays at full level (in both channels).
    expect(await rmsOf(out, 0.2, 1.8)).toBeGreaterThan(0.15);
  });

  test("volume 3 never clips; volume 0 is silent", async () => {
    const tone = await toneClip(2);
    const loud = await analyzeAudio(await encodeTimeline(timelineJob([tone], { plan: AUDIO_PLAN, volume: 3 })));
    expect(loud.peak).toBeLessThanOrEqual(1);
    expect(loud.rms).toBeGreaterThan(0.5); // three times the tone's 0.21
    const muted = await analyzeAudio(await encodeTimeline(timelineJob([tone], { plan: AUDIO_PLAN, volume: 0 })));
    expect(muted.durationSec).toBeGreaterThan(1.9);
    expect(muted.rms).toBeLessThan(0.001);
  });

  test("fades ramp the sound", async () => {
    const tone = await toneClip(4);
    const out = await encodeTimeline(timelineJob([tone], { plan: AUDIO_PLAN, fadeInSec: 1, fadeOutSec: 1 }));
    const middle = await rmsOf(out, 1.9, 2.1);
    expect(middle).toBeGreaterThan(0.15);
    expect(await rmsOf(out, 0, 0.1)).toBeLessThan(0.25 * middle);
    const halfway = await rmsOf(out, 0.45, 0.55);
    expect(halfway).toBeGreaterThan(0.35 * middle);
    expect(halfway).toBeLessThan(0.65 * middle);
    expect(await rmsOf(out, 3.9, 4)).toBeLessThan(0.25 * middle);

    // A part fades on the whole output's time: the second half starts at full level and fades out.
    const part = await encodeTimeline(timelineJob([tone], { plan: AUDIO_PLAN, fadeInSec: 1, fadeOutSec: 1, window: { start: 2, end: 4 } }));
    expect(await rmsOf(part, 0, 0.1)).toBeGreaterThan(0.8 * middle);
    expect(await rmsOf(part, 1.9, 2)).toBeLessThan(0.25 * middle);
  });

  test("reverse plays the sound backwards", async () => {
    const tones = await twoTones();
    await expectTone(tones.file, 0.2, 1.8, 440, "source: ");
    await expectTone(tones.file, 2.2, 3.8, 880, "source: ");
    const back = await encodeTimeline(timelineJob([tones], { plan: AUDIO_PLAN, reverse: true }));
    const b = await analyzeAudio(back);
    expect(b.durationSec).toBeGreaterThan(3.9);
    expect(b.durationSec).toBeLessThan(4.1);
    await expectTone(back, 0.2, 1.8, 880);
    await expectTone(back, 2.2, 3.8, 440);

    // Reversed and sped up: 2 s, still backwards and at pitch.
    const fast = await encodeTimeline(timelineJob([tones], { plan: AUDIO_PLAN, reverse: true, speed: 2 }));
    const f = await analyzeAudio(fast);
    expect(f.durationSec).toBeGreaterThan(1.9);
    expect(f.durationSec).toBeLessThan(2.1);
    await expectTone(fast, 0.1, 0.9, 880, "speed 2: ");
    await expectTone(fast, 1.1, 1.9, 440, "speed 2: ");
  });

  test("a window's sound starts at the window", async () => {
    const tones = await twoTones();
    const out = await encodeTimeline(timelineJob([tones], { plan: AUDIO_PLAN, window: { start: 2, end: 4 } }));
    const a = await analyzeAudio(out);
    expect(a.durationSec).toBeGreaterThan(1.9);
    expect(a.durationSec).toBeLessThan(2.1);
    await expectTone(out, 0.1, 1.9, 880);
  });

  test("each piece's sound fills exactly its own output samples", async () => {
    const block = (frames: number, value = 0.5): Planes => [new Float32Array(frames).fill(value), new Float32Array(frames).fill(value)];
    const writes: [number, number][] = [];
    const shaped: [number, number][] = [];
    const write: WriteSound = async (planes, first) => void writes.push([first, planes[0].length]);
    const shape = (planes: Planes, first: number) => void shaped.push([first, planes[0].length]);

    // Processed sound past the piece's end (a sample or two from rounding) is dropped, so the next piece starts on time.
    const long = new PieceSound(48_000, 48_012, write, shape);
    await long.push(block(5));
    await long.push(block(10));
    await long.push(block(3));
    await long.finish();
    expect(writes).toEqual([
      [48_000, 5],
      [48_005, 7],
    ]);
    expect(shaped).toEqual(writes); // volume and fade see exactly what is written, at its own time

    // Sound that runs short is made up with silence, in chunks of at most 1 s.
    writes.length = 0;
    const short = new PieceSound(0, 120_000, write, shape);
    await short.push(block(1_000));
    await short.finish();
    expect(writes).toEqual([
      [0, 1_000],
      [1_000, 48_000],
      [49_000, 48_000],
      [97_000, 23_000],
    ]);
  });

  test("progress grows to 1", async () => {
    const seen: number[] = [];
    await encodeTimeline(timelineJob([await clip({ seconds: 2 })], { onProgress: (p) => seen.push(p) }));
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.every((p, i) => i === 0 || p >= seen[i - 1])).toBe(true);
    expect(seen.slice(0, -1).every((p) => p <= 0.99)).toBe(true);
    expect(seen[seen.length - 1]).toBe(1);
  });

  test("an unreadable watermark rejects with InvalidEditError", async () => {
    const watermark: ImageOverlay = { image: new Blob(["not an image"]), widthPct: 20, opacity: 1, position: { anchor: "top-left" } };
    await expect(encodeTimeline(timelineJob([await clip({ seconds: 1 })], { watermark }))).rejects.toBeInstanceOf(InvalidEditError);
  });

  test("aborting rejects with ExportCanceledError", async () => {
    const moving = await clip({ seconds: 4 });
    const controller = new AbortController();
    const run = encodeTimeline(
      timelineJob([moving], {
        speed: 0.5,
        signal: controller.signal,
        onProgress: (p) => {
          if (p > 0) controller.abort();
        },
      })
    );
    await expect(run).rejects.toBeInstanceOf(ExportCanceledError);

    const early = new AbortController();
    early.abort();
    await expect(encodeTimeline(timelineJob([moving], { signal: early.signal }))).rejects.toBeInstanceOf(ExportCanceledError);

    // With sound, both loops stop.
    const tone = await toneClip(4);
    const withSound = new AbortController();
    const sounding = encodeTimeline(
      timelineJob([tone], {
        plan: AUDIO_PLAN,
        speed: 0.5,
        signal: withSound.signal,
        onProgress: (p) => {
          if (p > 0) withSound.abort();
        },
      })
    );
    await expect(sounding).rejects.toBeInstanceOf(ExportCanceledError);
  });
});
