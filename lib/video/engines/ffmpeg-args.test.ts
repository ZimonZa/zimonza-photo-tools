import { describe, expect, test } from "vitest";
import { buildSegments } from "@/lib/video/compose-plan";
import {
  BACKUP_MAX_PIECES,
  BACKUP_REVERSE_BYTES,
  backupTimelineCheck,
  buildFfmpegArgs,
  buildTimelineArgs,
  buildVideoFilter,
  ffmpegAssetUrls,
  parseFfmpegProbe,
  parseFfmpegTime,
} from "@/lib/video/engines/ffmpeg-args";
import type { ComposeClip, TimelineJob, VideoInfo } from "@/lib/video/engines/types";
import type { CropRect, FitMode, FrameEdits } from "@/lib/video/frame";
import type { Container, TrimRange } from "@/lib/video/recipe";

const E = { rotate: 0, flipH: false, flipV: false, crop: null, fit: null } as const;
const PLAN = { width: 1280, height: 720, videoBps: 1_500_000, audioBps: 128_000, steppedDown: false };

describe("buildFfmpegArgs", () => {
  test("trimmed encode with audio", () => {
    expect(buildFfmpegArgs({ inPath: "/in/input.mov", outPath: "/out.mp4", trim: { start: 2, end: 12 }, plan: PLAN, edits: E, container: "mp4" })).toEqual([
      "-hide_banner", "-ss", "2", "-i", "/in/input.mov", "-t", "10",
      "-map", "0:v:0", "-map", "0:a:0?",
      // Keep each frame's original timing — phone clips are often variable frame rate.
      "-fps_mode", "passthrough",
      "-vf", "scale=1280:720:flags=bicubic,setsar=1,format=yuv420p",
      "-c:v", "libx264", "-preset", "veryfast", "-b:v", "1500000", "-maxrate", "1800000", "-bufsize", "3000000",
      "-c:a", "aac", "-b:a", "128000", "-ac", "2",
      "-movflags", "+faststart", "-y", "/out.mp4",
    ]);
  });

  test("audioBps 0 drops audio and no trim omits seek flags", () => {
    const args = buildFfmpegArgs({ inPath: "/in/a.mp4", outPath: "/out.mp4", trim: null, plan: { ...PLAN, audioBps: 0 }, edits: E, container: "mp4" });
    expect(args).toContain("-an");
    expect(args).not.toContain("0:a:0?");
    expect(args).not.toContain("-c:a");
    expect(args).not.toContain("-ss");
    expect(args).not.toContain("-t");
  });
});

describe("buildVideoFilter", () => {
  test("rotate, flip, crop then scale", () => {
    expect(
      buildVideoFilter({ ...E, rotate: 90, flipH: true, crop: { left: 0, top: 10, width: 400, height: 600 } }, { width: 400, height: 600 })
    ).toEqual({ complex: false, graph: "transpose=1,hflip,crop=400:600:0:10,scale=400:600:flags=bicubic,setsar=1,format=yuv420p" });
  });

  test("180 turn and vertical flip", () => {
    expect(buildVideoFilter({ ...E, rotate: 180, flipV: true }, { width: 640, height: 360 }).graph).toBe(
      "transpose=1,transpose=1,vflip,scale=640:360:flags=bicubic,setsar=1,format=yuv420p"
    );
  });

  test("cover fit scales up then crops", () => {
    expect(buildVideoFilter({ ...E, rotate: 270, fit: "cover" }, { width: 360, height: 360 }).graph).toBe(
      "transpose=2,scale=360:360:force_original_aspect_ratio=increase:flags=bicubic,crop=360:360,setsar=1,format=yuv420p"
    );
  });

  test("blur fit builds a filter_complex graph", () => {
    expect(buildVideoFilter({ ...E, fit: "blur" }, { width: 1080, height: 1920 })).toEqual({
      complex: true,
      graph:
        "[0:v]split=2[bgsrc][fgsrc];" +
        "[bgsrc]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,boxblur=10:2,scale=1080:1920,eq=brightness=-0.08[bg];" +
        "[fgsrc]scale=1080:1920:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=bicubic[fg];" +
        "[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p[v]",
    });
  });

  test("blur fit applies the other edits before splitting", () => {
    expect(buildVideoFilter({ ...E, rotate: 90, fit: "blur" }, { width: 360, height: 640 }).graph).toMatch(
      /^\[0:v\]transpose=1,split=2\[bgsrc\]\[fgsrc\];/
    );
  });
});

describe("buildFfmpegArgs edits and container", () => {
  const base = { inPath: "/in/a.mp4", trim: null, plan: PLAN };

  test("blur uses -filter_complex and maps [v]", () => {
    const args = buildFfmpegArgs({ ...base, outPath: "/out.mp4", edits: { ...E, fit: "blur" }, container: "mp4" });
    expect(args).toContain("-filter_complex");
    expect(args).not.toContain("-vf");
    const i = args.indexOf("-map");
    expect(args.slice(i, i + 2)).toEqual(["-map", "[v]"]);
    expect(args).not.toContain("0:v:0");
  });

  test("webm uses VP9 + Opus and no faststart", () => {
    const args = buildFfmpegArgs({ ...base, outPath: "/out.webm", edits: E, container: "webm" });
    const at = (k: string) => args[args.indexOf(k) + 1];
    expect(at("-c:v")).toBe("libvpx-vp9");
    expect(at("-cpu-used")).toBe("5");
    expect(at("-g")).toBe("1"); // core crashes on inter frames
    expect(at("-b:v")).toBe("1500000");
    expect(at("-c:a")).toBe("libopus");
    expect(at("-compression_level")).toBe("3"); // core crashes above this
    expect(at("-b:a")).toBe("128000");
    expect(args).not.toContain("-movflags");
    expect(args).not.toContain("libx264");
    expect(args).not.toContain("-preset");
  });
});

describe("parseFfmpegTime", () => {
  test("reads the encoded time from a progress line", () => {
    expect(parseFfmpegTime("frame=  50 fps=12 q=28.0 size=256kB time=00:01:02.50 bitrate=33.5kbits/s")).toBe(62.5);
  });

  test("returns null when there is no usable time", () => {
    expect(parseFfmpegTime("time=N/A")).toBeNull();
    expect(parseFfmpegTime("Stream mapping:")).toBeNull();
  });
});

const HEVC_ROTATED = [
  "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from '/in/input.mov':",
  "  Duration: 00:00:12.34, start: 0.000000, bitrate: 15000 kb/s",
  "  Stream #0:0[0x1](und): Video: hevc (Main) (hvc1 / 0x31637668), yuv420p(tv, bt709), 1920x1080, 14800 kb/s, 29.97 fps, 29.97 tbr, 600 tbn (default)",
  "      Side data:",
  "        displaymatrix: rotation of -90.00 degrees",
  "  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 128 kb/s (default)",
].join("\n");

describe("parseFfmpegProbe", () => {
  test("reads a rotated HEVC phone clip as display size", () => {
    expect(parseFfmpegProbe(HEVC_ROTATED)).toEqual({
      durationSec: 12.34,
      startSec: 0,
      width: 1080,
      height: 1920,
      rotation: 90,
      videoCodec: "hevc",
      audioCodec: "aac",
      hasAudio: true,
    });
  });

  test("reads the legacy rotate metadata line", () => {
    const log = [
      "  Duration: 00:01:00.00, start: 0.000000, bitrate: 900 kb/s",
      "    Stream #0:0(und): Video: h264 (High) (avc1 / 0x31637661), yuv420p, 1280x720, 800 kb/s, 30 fps",
      "    Metadata:",
      "      rotate          : 270",
    ].join("\n");
    expect(parseFfmpegProbe(log)).toEqual({
      durationSec: 60,
      startSec: 0,
      width: 720,
      height: 1280,
      rotation: 270,
      videoCodec: "h264",
      audioCodec: null,
      hasAudio: false,
    });
  });

  test("reads a non-zero container start time", () => {
    expect(parseFfmpegProbe(HEVC_ROTATED.replace("start: 0.000000", "start: 1.400000"))?.startSec).toBe(1.4);
  });

  test("returns null when there is no video stream", () => {
    expect(
      parseFfmpegProbe("  Duration: 00:00:05.00, start: 0.0\n  Stream #0:0: Audio: mp3, 44100 Hz, stereo, fltp, 128 kb/s")
    ).toBeNull();
  });
});

describe("ffmpegAssetUrls", () => {
  test("serves from the site root", () => {
    expect(ffmpegAssetUrls("")).toEqual({
      coreURL: "/ffmpeg/core/ffmpeg-core.js",
      wasmURL: "/ffmpeg/core/ffmpeg-core.wasm",
      classWorkerURL: "/ffmpeg/esm/worker.js",
    });
  });

  test("prefixes the GitHub Pages base path", () => {
    expect(ffmpegAssetUrls("/zimonza-photo-tools").coreURL).toBe("/zimonza-photo-tools/ffmpeg/core/ffmpeg-core.js");
  });
});

describe("buildTimelineArgs", () => {
  const info = (o: Partial<VideoInfo> = {}): VideoInfo => ({
    durationSec: 4,
    startSec: 0,
    width: 1280,
    height: 720,
    rotation: 0,
    videoCodec: "h264",
    audioCodec: "aac",
    hasAudio: true,
    readableByMediabunny: false,
    ...o,
  });
  const clip = (o: Partial<VideoInfo> = {}, frame: { crop?: CropRect; fit?: FitMode } = {}): ComposeClip => ({
    file: new File([], "a.mp4"),
    info: info(o),
    crop: frame.crop ?? null,
    fit: frame.fit ?? null,
  });

  interface Options {
    trims?: (TrimRange | null)[];
    speed?: number;
    reverse?: boolean;
    loop?: number;
    window?: TrimRange;
    volume?: number;
    fadeInSec?: number;
    fadeOutSec?: number;
  }
  /** Segments from `buildSegments`, the window defaulting to the whole output. */
  function timeline(clips: ComposeClip[], o: Options = {}): TimelineJob {
    const ranges = clips.map((c, i) => o.trims?.[i] ?? { start: 0, end: c.info.durationSec });
    const segments = buildSegments(ranges, o.speed ?? 1, o.reverse ?? false, o.loop ?? 1);
    const totalSec = segments[segments.length - 1].outEnd;
    return {
      clips,
      segments,
      totalSec,
      window: o.window ?? { start: 0, end: totalSec },
      volume: o.volume ?? 1,
      fadeInSec: o.fadeInSec ?? 0,
      fadeOutSec: o.fadeOutSec ?? 0,
      text: null,
      watermark: null,
    };
  }
  const args = (
    t: TimelineJob,
    o: { overlay?: boolean; plan?: typeof PLAN; edits?: FrameEdits; container?: Container } = {}
  ) =>
    buildTimelineArgs({
      inPaths: t.clips.map((_, i) => `/in/input${i}.mp4`),
      overlayPath: o.overlay ? "/overlay.png" : null,
      outPath: o.container === "webm" ? "/out.webm" : "/out.mp4",
      timeline: t,
      plan: o.plan ?? PLAN,
      edits: o.edits ?? E,
      container: o.container ?? "mp4",
    });
  const graphOf = (a: string[]) => a[a.indexOf("-filter_complex") + 1];
  const NORMALISE = "aresample=48000,aformat=channel_layouts=stereo:sample_fmts=fltp";
  const SCALE = "scale=1280:720:flags=bicubic,setsar=1,format=yuv420p";

  test("each windowed segment is its own input, trimmed with -ss/-t", () => {
    expect(args(timeline([clip(), clip()], { trims: [null, { start: 1, end: 3 }] }))).toEqual([
      "-hide_banner",
      "-ss", "0", "-t", "4", "-i", "/in/input0.mp4",
      "-ss", "1", "-t", "2", "-i", "/in/input1.mp4",
      "-filter_complex",
      `[0:v]${SCALE}[v0];` +
        `[0:a]${NORMALISE},atrim=duration=4,apad=whole_dur=4[a0];` +
        `[1:v]${SCALE}[v1];` +
        `[1:a]${NORMALISE},atrim=duration=2,apad=whole_dur=2[a1];` +
        "[v0][a0][v1][a1]concat=n=2:v=1:a=1[vout][aout]",
      "-map", "[vout]", "-map", "[aout]",
      "-fps_mode", "passthrough",
      "-c:v", "libx264", "-preset", "veryfast", "-b:v", "1500000", "-maxrate", "1800000", "-bufsize", "3000000",
      "-c:a", "aac", "-b:a", "128000", "-ac", "2",
      "-movflags", "+faststart", "-y", "/out.mp4",
    ]);
  });

  test("a window keeps only its pieces, cut to it", () => {
    // Output 0-4 s is clip 1, 4-6 s is clip 2's 1-3 s; the window 3-5 s cuts both.
    const a = args(timeline([clip(), clip()], { trims: [null, { start: 1, end: 3 }], window: { start: 3, end: 5 } }));
    expect(a.slice(1, 13)).toEqual([
      "-ss", "3", "-t", "1", "-i", "/in/input0.mp4",
      "-ss", "1", "-t", "1", "-i", "/in/input1.mp4",
    ]);
    // A loop of one clip mounts it once but reads it once per play.
    const looped = args(timeline([clip({ durationSec: 2 })], { loop: 3 }));
    expect(looped.filter((x) => x === "/in/input0.mp4")).toHaveLength(3);
    expect(graphOf(looped)).toContain("concat=n=3:v=1:a=1");
  });

  test("speed uses setpts, fps 30 and an atempo chain", () => {
    // Sped up: re-timed first, so the frames `fps` drops are never turned, scaled or blurred.
    const g = graphOf(args(timeline([clip({ durationSec: 8 })], { speed: 4 })));
    expect(g).toContain(`[0:v]setpts=PTS/4,fps=30,${SCALE}[v0]`);
    expect(g).toContain(`[0:a]atempo=2,atempo=2,${NORMALISE},atrim=duration=2,apad=whole_dur=2[a0]`);
    expect(args(timeline([clip({ durationSec: 8 })], { speed: 4 })).slice(1, 7)).toEqual(["-ss", "0", "-t", "8", "-i", "/in/input0.mp4"]);

    // Slow motion: scaled first, so the frames `fps` repeats aren't scaled again.
    const slow = graphOf(args(timeline([clip({ durationSec: 1 })], { speed: 0.25 })));
    expect(slow).toContain(`[0:v]${SCALE},setpts=PTS/0.25,fps=30[v0]`);
    expect(slow).toContain("[0:a]atempo=0.5,atempo=0.5,");
    // Normal speed keeps each frame's own timing: no setpts, no fps.
    const plain = graphOf(args(timeline([clip()])));
    expect(plain).not.toContain("setpts");
    expect(plain).not.toContain("fps=");
    expect(plain).not.toContain("atempo");
  });

  test("reverse comes after scaling so it buffers output-size frames", () => {
    // Clip 2 plays first, each clip backwards.
    const a = args(timeline([clip(), clip({ durationSec: 2 })], { reverse: true }));
    expect(a.slice(1, 13)).toEqual([
      "-ss", "0", "-t", "2", "-i", "/in/input1.mp4",
      "-ss", "0", "-t", "4", "-i", "/in/input0.mp4",
    ]);
    const g = graphOf(a);
    // Re-timed to 30 fps before scaling, reversed after it: it holds exactly the output's frames.
    expect(g).toContain(`[0:v]fps=30,${SCALE},reverse[v0]`);
    expect(g).toContain(`[0:a]areverse,${NORMALISE},atrim=duration=2,apad=whole_dur=2[a0]`);
    expect(g.indexOf("scale=")).toBeLessThan(g.indexOf("reverse"));

    const fast = graphOf(args(timeline([clip()], { reverse: true, speed: 2 })));
    expect(fast).toContain(`[0:v]setpts=PTS/2,fps=30,${SCALE},reverse[v0]`);
    expect(fast).toContain("[0:a]areverse,atempo=2,");

    const slow = graphOf(args(timeline([clip()], { reverse: true, speed: 0.5 })));
    expect(slow).toContain(`[0:v]${SCALE},setpts=PTS/0.5,fps=30,reverse[v0]`);
  });

  test("a silent clip gets anullsrc of its length", () => {
    const g = graphOf(args(timeline([clip({ durationSec: 3 }), clip({ durationSec: 4, hasAudio: false })], { speed: 2 })));
    expect(g).toContain("anullsrc=r=48000:cl=stereo,atrim=duration=2[a1]");
    expect(g).not.toContain("[1:a]");
    expect(g).toContain("[v0][a0][v1][a1]concat=n=2:v=1:a=1");
  });

  test("segments are joined with concat, then overlay, fades and volume", () => {
    const t = timeline([clip({ durationSec: 5 }), clip({ durationSec: 5 })], { fadeInSec: 1, fadeOutSec: 1, volume: 2 });
    const a = args(t, { overlay: true });
    // The overlay is the last input: one picture, which `overlay` repeats on every frame.
    expect(a.slice(13, 15)).toEqual(["-i", "/overlay.png"]);
    const g = graphOf(a);
    expect(g).toContain("[v0][a0][v1][a1]concat=n=2:v=1:a=1[cv][ca];");
    expect(g).toContain("[cv][2:v]overlay=0:0,fade=t=in:st=0:d=1,fade=t=out:st=9:d=1[vout]");
    expect(g).toContain("[ca]volume=2,alimiter=limit=0.97:level=0,afade=t=in:st=0:d=1,afade=t=out:st=9:d=1[aout]");
  });

  test("no limiter at volume 1 and no overlay without one", () => {
    const g = graphOf(args(timeline([clip()])));
    expect(g).not.toContain("volume");
    expect(g).not.toContain("alimiter");
    expect(g).not.toContain("overlay=0:0");
    expect(args(timeline([clip()]))).not.toContain("/overlay.png");
    // Quieter needs no limiter.
    expect(graphOf(args(timeline([clip()], { volume: 0.5 })))).toContain("[ca]volume=0.5[aout]");
  });

  test("fades follow whole-output time in a part window", () => {
    const t = (window: TrimRange, fadeInSec: number, fadeOutSec: number) =>
      timeline([clip({ durationSec: 10 })], { window, fadeInSec, fadeOutSec });
    // Both fades reach into 4-10 s. ffmpeg's fades can't start before 0, so the part is moved to its
    // whole-output time around them, and back.
    const g = graphOf(args(t({ start: 4, end: 10 }, 5, 3)));
    expect(g).toContain("[cv]setpts=PTS+4/TB,fade=t=in:st=0:d=5,fade=t=out:st=7:d=3,setpts=PTS-4/TB[vout]");
    expect(g).toContain("[ca]asetpts=PTS+4/TB,afade=t=in:st=0:d=5,afade=t=out:st=7:d=3,asetpts=PTS-4/TB[aout]");
    // A fade outside the window is left out.
    const first = graphOf(args(t({ start: 0, end: 4 }, 1, 3)));
    expect(first).toContain("fade=t=in:st=0:d=1[vout]");
    expect(first).not.toContain("fade=t=out");
    expect(first).not.toContain("setpts");
    const last = graphOf(args(t({ start: 5, end: 10 }, 1, 3)));
    expect(last).toContain("[cv]setpts=PTS+5/TB,fade=t=out:st=7:d=3,setpts=PTS-5/TB[vout]");
    expect(last).not.toContain("fade=t=in");
  });

  test("without audio: concat has no audio, no audio chains and -an", () => {
    const a = args(timeline([clip(), clip({ hasAudio: false })], { fadeInSec: 1, volume: 2 }), { plan: { ...PLAN, audioBps: 0 } });
    const g = graphOf(a);
    expect(g).toContain("[v0][v1]concat=n=2:v=1:a=0[cv]");
    expect(g).not.toMatch(/\[\d+:a\]|anullsrc|afade|volume|\[a\d\]/);
    expect(a).toContain("-an");
    expect(a).not.toContain("[aout]");
    expect(a).not.toContain("-c:a");
  });

  test("each clip keeps its own crop and fit, the user's turn and flips apply to every clip", () => {
    const crop = { left: 0, top: 0, width: 720, height: 720 };
    const g = graphOf(
      args(timeline([clip(), clip({}, { crop, fit: "blur" }), clip({}, { fit: "cover" })]), {
        edits: { ...E, rotate: 90, flipH: true },
      })
    );
    expect(g).toContain("[0:v]transpose=1,hflip,scale=1280:720:flags=bicubic,setsar=1,format=yuv420p[v0]");
    // The blur graph, with its labels made this piece's own.
    expect(g).toContain(
      "[1:v]transpose=1,hflip,crop=720:720:0:0,split=2[p1bgsrc][p1fgsrc];" +
        "[p1bgsrc]scale=320:180:force_original_aspect_ratio=increase,crop=320:180,boxblur=10:2,scale=1280:720,eq=brightness=-0.08[p1bg];" +
        "[p1fgsrc]scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=bicubic[p1fg];" +
        "[p1bg][p1fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p[v1]"
    );
    expect(g).toContain(
      "[2:v]transpose=1,hflip,scale=1280:720:force_original_aspect_ratio=increase:flags=bicubic,crop=1280:720,setsar=1,format=yuv420p[v2]"
    );

    // A sped-up blur piece is re-timed before the turn, the flips, the crop and the blur graph...
    const fast = graphOf(
      args(timeline([clip({}, { crop, fit: "blur" })], { speed: 2 }), { edits: { ...E, rotate: 90, flipH: true } })
    );
    expect(fast).toContain("[0:v]setpts=PTS/2,fps=30,transpose=1,hflip,crop=720:720:0:0,split=2[p0bgsrc][p0fgsrc];");
    expect(fast).toContain("[p0bg][p0fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p[v0]");
    // ...and a reversed one reversed after the blur graph's end.
    const back = graphOf(args(timeline([clip({}, { fit: "blur" })], { speed: 2, reverse: true })));
    expect(back).toContain("[0:v]setpts=PTS/2,fps=30,split=2[p0bgsrc][p0fgsrc];");
    expect(back).toContain("[p0bg][p0fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p,reverse[v0]");
    // A slow-motion blur piece is re-timed first too: after the blur graph's overlay `fps` would lose the
    // last source frame.
    const slow = graphOf(args(timeline([clip({}, { fit: "blur" })], { speed: 0.5, reverse: true })));
    expect(slow).toContain("[0:v]setpts=PTS/0.5,fps=30,split=2[p0bgsrc][p0fgsrc];");
    expect(slow).toContain("[p0bg][p0fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p,reverse[v0]");
  });

  test("a piece shorter than one output frame is left out", () => {
    // Output 0-4 s is clip 1, 4-8 s clip 2; the window ends 10 ms into clip 2, which can't hold a frame.
    expect(args(timeline([clip(), clip()], { window: { start: 0, end: 4.01 } }))).toEqual([
      "-hide_banner",
      "-ss", "0", "-t", "4", "-i", "/in/input0.mp4",
      "-filter_complex",
      `[0:v]${SCALE}[v0];` + `[0:a]${NORMALISE},atrim=duration=4,apad=whole_dur=4[a0];` + "[v0][a0]concat=n=1:v=1:a=1[vout][aout]",
      "-map", "[vout]", "-map", "[aout]",
      "-fps_mode", "passthrough",
      "-c:v", "libx264", "-preset", "veryfast", "-b:v", "1500000", "-maxrate", "1800000", "-bufsize", "3000000",
      "-c:a", "aac", "-b:a", "128000", "-ac", "2",
      "-movflags", "+faststart", "-y", "/out.mp4",
    ]);
    // A window starting 10 ms before clip 2.
    expect(args(timeline([clip(), clip()], { window: { start: 3.99, end: 8 } })).slice(1, 7)).toEqual([
      "-ss", "0", "-t", "4", "-i", "/in/input1.mp4",
    ]);
    // At 0.25x a 1.5 ms sliver reads 0.4 ms of source, which `-t` would round to 0 (no limit at all).
    const slow = args(timeline([clip(), clip()], { speed: 0.25, window: { start: 0, end: 16.0015 } }));
    expect(slow.slice(1, 8)).toEqual(["-ss", "0", "-t", "4", "-i", "/in/input0.mp4", "-filter_complex"]);
    expect(slow.filter((x, i) => slow[i - 1] === "-t")).toEqual(["4"]);
    // One whole frame is kept.
    expect(args(timeline([clip(), clip()], { window: { start: 0, end: 4 + 1 / 30 } })).slice(7, 13)).toEqual([
      "-ss", "0", "-t", "0.033", "-i", "/in/input1.mp4",
    ]);
    // A window with nothing but a sliver has no video.
    expect(() => args(timeline([clip(), clip()], { window: { start: 3.99, end: 4.01 } }))).toThrow(
      "The timeline has no video in this window."
    );
  });

  test("the codec arguments are the plain command's", () => {
    for (const container of ["mp4", "webm"] as const) {
      for (const plan of [PLAN, { ...PLAN, audioBps: 0 }]) {
        const outPath = container === "webm" ? "/out.webm" : "/out.mp4";
        const plain = buildFfmpegArgs({ inPath: "/in/input.mp4", outPath, trim: null, plan, edits: E, container });
        const tl = args(timeline([clip()]), { plan, container });
        expect(tl.slice(tl.indexOf("-c:v"))).toEqual(plain.slice(plain.indexOf("-c:v")));
      }
    }
  });
});

describe("backupTimelineCheck", () => {
  const info: VideoInfo = {
    durationSec: 60,
    startSec: 0,
    width: 1280,
    height: 720,
    rotation: 0,
    videoCodec: "h264",
    audioCodec: "aac",
    hasAudio: true,
    readableByMediabunny: false,
  };
  const one = (sec: number): ComposeClip => ({ file: new File([], "a.avi"), info: { ...info, durationSec: sec }, crop: null, fit: null });
  const timeline = (clips: ComposeClip[], o: { reverse?: boolean; loop?: number; speed?: number; window?: TrimRange } = {}): TimelineJob => {
    const segments = buildSegments(
      clips.map((c) => ({ start: 0, end: c.info.durationSec })),
      o.speed ?? 1,
      o.reverse ?? false,
      o.loop ?? 1
    );
    const totalSec = segments[segments.length - 1].outEnd;
    return { clips, segments, totalSec, window: o.window ?? { start: 0, end: totalSec }, volume: 1, fadeInSec: 0, fadeOutSec: 0, text: null, watermark: null };
  };

  test("limits", () => {
    expect(BACKUP_MAX_PIECES).toBe(12);
    expect(BACKUP_REVERSE_BYTES).toBe(600_000_000);
  });

  test("joins up to 12 windowed pieces", () => {
    expect(backupTimelineCheck(PLAN, timeline([one(2)], { loop: 6 }))).toEqual({ ok: true });
    expect(backupTimelineCheck(PLAN, timeline([one(2), one(2)], { loop: 6 }))).toEqual({ ok: true });
    expect(backupTimelineCheck(PLAN, timeline([one(2), one(2), one(2)], { loop: 5 }))).toEqual({
      ok: false,
      reason: "The backup engine can join up to 12 pieces. Use fewer clips or loops.",
    });
    // A piece shorter than one output frame is left out, so it doesn't count: 12 pieces and 10 ms of a 13th.
    expect(backupTimelineCheck(PLAN, timeline([one(2)], { loop: 13, window: { start: 0, end: 24.01 } }))).toEqual({ ok: true });
    // A part counts only the pieces in its window: 15 pieces of 2 s, a 10 s part holds 5.
    expect(backupTimelineCheck(PLAN, timeline([one(2), one(2), one(2)], { loop: 5, window: { start: 10, end: 20 } }))).toEqual({
      ok: true,
    });
  });

  test("reversed frames are held at the output size", () => {
    // 1280x720 frames of 1.3824 MB: 600 MB holds 434 frames, 14.47 s at 30 fps.
    expect(backupTimelineCheck(PLAN, timeline([one(14)], { reverse: true }))).toEqual({ ok: true });
    const tooLong = { ok: false, reason: "This reverse is too long for the backup engine at this size.", smallerMayWork: true };
    expect(backupTimelineCheck(PLAN, timeline([one(15)], { reverse: true }))).toEqual(tooLong);
    // Every reversed piece counts; output seconds, so slow motion holds more frames.
    expect(backupTimelineCheck(PLAN, timeline([one(8), one(8)], { reverse: true }))).toEqual(tooLong);
    expect(backupTimelineCheck(PLAN, timeline([one(4)], { reverse: true, speed: 0.25 }))).toEqual(tooLong);
    expect(backupTimelineCheck(PLAN, timeline([one(28)], { reverse: true, speed: 2 }))).toEqual({ ok: true });
    // Only the window's pieces are encoded.
    expect(backupTimelineCheck(PLAN, timeline([one(30)], { reverse: true, window: { start: 0, end: 10 } }))).toEqual({ ok: true });
    // A smaller size holds more.
    expect(backupTimelineCheck({ ...PLAN, width: 640, height: 360 }, timeline([one(15)], { reverse: true }))).toEqual({ ok: true });
    // Forward play holds nothing.
    expect(backupTimelineCheck(PLAN, timeline([one(600)]))).toEqual({ ok: true });
  });
});
