import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from "mediabunny";
import { describe, expect, test } from "vitest";
import { buildSegments } from "@/lib/video/compose-plan";
import { encodeTimeline, reverseWindowFrames } from "@/lib/video/engines/composer";
import type { ComposeClip, EncodeJob, TimelineJob } from "@/lib/video/engines/types";
import { probeWithMediabunny, webcodecsEngine } from "@/lib/video/engines/webcodecs";
import { ExportCanceledError, InvalidEditError } from "@/lib/video/errors";
import type { CropRect, FitMode, FrameEdits } from "@/lib/video/frame";
import { renderOverlayFrame } from "@/lib/video/overlay";
import type { Container, ImageOverlay, TextOverlay, TrimRange } from "@/lib/video/recipe";
import { isBlue, isGreen, isRed, isWhite, type Rgb } from "@/lib/video/test-utils/colors";
import { makeTestClip, type TestClipOptions } from "@/lib/video/test-utils/make-clip";
import { inspectMp4, pixelAt } from "@/lib/video/test-utils/mp4";

const W = 320;
const H = 240;
const NO_EDITS: FrameEdits = { rotate: 0, flipH: false, flipV: false, crop: null, fit: null };
const PLAN = { width: W, height: H, videoBps: 500_000, audioBps: 0, steppedDown: false };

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
      volume: 1,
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

/** Root mean square of every audio sample in the file, over all channels. */
async function audioRms(blob: Blob): Promise<number> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error("No audio track");
    let sum = 0;
    let count = 0;
    for await (const { buffer } of new AudioBufferSink(track).buffers()) {
      for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
        const data = buffer.getChannelData(ch);
        for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
        count += buffer.length;
      }
    }
    return Math.sqrt(sum / count);
  } finally {
    input.dispose();
  }
}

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

  test("the audio track is silence for the window when the plan has audio", async () => {
    const tone = await clip({ seconds: 3, audio: true });
    expect(await audioRms(tone.file)).toBeGreaterThan(0.1); // the source is a loud tone
    const plan = { ...PLAN, audioBps: 96_000 };
    const mp4 = await encodeTimeline(timelineJob([tone], { plan, window: { start: 0.5, end: 2.5 } }));
    const m = await inspectMp4(mp4);
    expect(m).toMatchObject({ videoCodec: "avc", audioCodec: "aac" });
    expect(m.audioDurationSec).toBeGreaterThan(1.9);
    expect(m.audioDurationSec).toBeLessThan(2.1);
    expect(await audioRms(mp4)).toBeLessThan(1e-4);

    const webm = await encodeTimeline(timelineJob([tone], { plan, container: "webm" }));
    expect(webm.type).toBe("video/webm");
    expect(await inspectMp4(webm)).toMatchObject({ videoCodec: "vp9", audioCodec: "opus", width: W, height: H });
    expect(await audioRms(webm)).toBeLessThan(1e-4);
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
  });
});
