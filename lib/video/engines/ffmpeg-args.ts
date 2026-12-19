import type { EncodePlan } from "@/lib/video/bitrate";
import { atempoChain, needsResample, OUTPUT_FPS, windowSegments, type Segment } from "@/lib/video/compose-plan";
import type { ComposeClip, SupportCheck, TimelineJob, VideoInfo } from "@/lib/video/engines/types";
import type { FrameEdits } from "@/lib/video/frame";
import { displaySize, toEven, type Rotation, type Size } from "@/lib/video/geometry";
import type { Container, TrimRange } from "@/lib/video/recipe";

/** Seconds as ffmpeg wants them: up to millisecond precision, no trailing zeros. */
function secs(n: number): string {
  return Number(n.toFixed(3)).toString();
}

/** A factor (speed, volume) without floating-point noise. */
function num(n: number): string {
  return Number(n.toFixed(6)).toString();
}

/** Video filter for the edits, in the order rotate, flip H, flip V, crop, then resize or fit into `out`. */
export function buildVideoFilter(edits: FrameEdits, out: Size): { complex: boolean; graph: string } {
  const steps: string[] = [];
  if (edits.rotate === 90) steps.push("transpose=1");
  else if (edits.rotate === 180) steps.push("transpose=1", "transpose=1");
  else if (edits.rotate === 270) steps.push("transpose=2");
  if (edits.flipH) steps.push("hflip");
  if (edits.flipV) steps.push("vflip");
  if (edits.crop) {
    const c = edits.crop;
    steps.push(`crop=${c.width}:${c.height}:${c.left}:${c.top}`);
  }
  const { width: w, height: h } = out;

  if (edits.fit === "blur") {
    // Blur a quarter-size copy (cheap), darken it, and lay the whole picture on top.
    const bw = toEven(w / 4);
    const bh = toEven(h / 4);
    const head = ["[0:v]", ...(steps.length ? [steps.join(",") + ","] : [])].join("");
    return {
      complex: true,
      graph:
        `${head}split=2[bgsrc][fgsrc];` +
        `[bgsrc]scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},boxblur=10:2,scale=${w}:${h},eq=brightness=-0.08[bg];` +
        `[fgsrc]scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=bicubic[fg];` +
        "[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p[v]",
    };
  }
  if (edits.fit === "cover") {
    steps.push(`scale=${w}:${h}:force_original_aspect_ratio=increase:flags=bicubic`, `crop=${w}:${h}`);
  } else {
    steps.push(`scale=${w}:${h}:flags=bicubic`);
  }
  steps.push("setsar=1", "format=yuv420p");
  return { complex: false, graph: steps.join(",") };
}

/** Codec, bitrate, sound and faststart arguments for the plan; shared by the plain and timeline commands. */
function encoderArgs(plan: EncodePlan, container: Container): string[] {
  const withAudio = plan.audioBps > 0;
  const webm = container === "webm";
  return [
    // The self-hosted single-thread core's libvpx-vp9 crashes ("memory access out of bounds") on
    // inter-predicted frames and with -deadline realtime at -cpu-used 5+, and its libopus crashes above
    // compression level 3. So: all-intra VP9 (-g 1) and a low Opus complexity. Drop both workarounds
    // (and prefer -deadline realtime -cpu-used 8) once the core is rebuilt or upgraded.
    ...(webm
      ? ["-c:v", "libvpx-vp9", "-cpu-used", "5", "-g", "1"]
      : ["-c:v", "libx264", "-preset", "veryfast"]),
    "-b:v", String(plan.videoBps),
    "-maxrate", String(Math.round(plan.videoBps * 1.2)),
    "-bufsize", String(plan.videoBps * 2),
    ...(withAudio ? [...(webm ? ["-c:a", "libopus", "-compression_level", "3"] : ["-c:a", "aac"]), "-b:a", String(plan.audioBps), "-ac", "2"] : ["-an"]),
    ...(webm ? [] : ["-movflags", "+faststart"]),
  ];
}

/** ffmpeg command for one encode pass. ffmpeg auto-rotates, so edits apply to the picture as the user sees it. */
export function buildFfmpegArgs(a: {
  inPath: string;
  outPath: string;
  trim: TrimRange | null;
  plan: EncodePlan;
  edits: FrameEdits;
  container: Container;
}): string[] {
  const { plan, trim } = a;
  const withAudio = plan.audioBps > 0;
  const filter = buildVideoFilter(a.edits, { width: plan.width, height: plan.height });
  return [
    "-hide_banner",
    ...(trim ? ["-ss", secs(trim.start)] : []),
    "-i", a.inPath,
    ...(trim ? ["-t", secs(trim.end - trim.start)] : []),
    ...(filter.complex ? ["-filter_complex", filter.graph, "-map", "[v]"] : ["-map", "0:v:0"]),
    ...(withAudio ? ["-map", "0:a:0?"] : []),
    // Keep each frame's original timing — phone clips are often variable frame rate.
    "-fps_mode", "passthrough",
    ...(filter.complex ? [] : ["-vf", filter.graph]),
    ...encoderArgs(plan, a.container),
    "-y", a.outPath,
  ];
}

/** Most pieces (windowed segments) one backup timeline encode joins: each is its own input and decoder. */
export const BACKUP_MAX_PIECES = 12;
/** Most bytes of output-size frames the backup engine's `reverse` filters may hold at once. */
export const BACKUP_REVERSE_BYTES = 600_000_000;
/** The user's turn and flips, which apply to every clip of a timeline. */
type Turn = Pick<FrameEdits, "rotate" | "flipH" | "flipV">;
/** Bytes of one yuv420p frame per pixel. */
const YUV420_BYTES_PER_PIXEL = 1.5;
/** Output sound: 48 kHz stereo, as the fast engine writes it. */
const SOUND_RATE = 48000;
const NORMALISE_SOUND = `aresample=${SOUND_RATE},aformat=channel_layouts=stereo:sample_fmts=fltp`;
/** Peak the limiter allows after a volume boost (the fast engine soft-limits too). */
const LIMIT = 0.97;
/** Slack for comparing piece lengths computed in floating point. */
const EPS = 1e-6;

/**
 * The window's pieces the backup engine encodes: `windowSegments` without the pieces shorter than one
 * output frame. Such a sliver (a part edge just past a clip edge) holds no frame of its own, and its
 * `-t` can round to 0, which ffmpeg reads as no limit. Its picture and its sound are both left out, so
 * they stay in step; the part is shorter by under one frame.
 */
function backupPieces(timeline: TimelineJob): Segment[] {
  return windowSegments(timeline.segments, timeline.window).filter((p) => p.outEnd - p.outStart >= 1 / OUTPUT_FPS - EPS);
}

/**
 * Whether the backup engine can run this timeline's window: at most `BACKUP_MAX_PIECES` pieces, and
 * reversed pieces whose output-size frames fit `BACKUP_REVERSE_BYTES` (a smaller size may).
 */
export function backupTimelineCheck(plan: EncodePlan, timeline: TimelineJob): SupportCheck {
  const pieces = backupPieces(timeline);
  if (pieces.length > BACKUP_MAX_PIECES) {
    return { ok: false, reason: "The backup engine can join up to 12 pieces. Use fewer clips or loops." };
  }
  const frameBytes = plan.width * plan.height * YUV420_BYTES_PER_PIXEL;
  const reverseBytes = pieces
    .filter((p) => p.reverse)
    .reduce((sum, p) => sum + (p.outEnd - p.outStart) * OUTPUT_FPS * frameBytes, 0);
  if (reverseBytes > BACKUP_REVERSE_BYTES) {
    return { ok: false, reason: "This reverse is too long for the backup engine at this size.", smallerMayWork: true };
  }
  return { ok: true };
}

/**
 * The piece's picture as `[v{k}]`: turned, flipped, cropped and fitted (`buildVideoFilter`); for
 * speed ≠ 1 or reverse also re-timed to 30 fps, and reversed last, so `reverse` holds exactly the
 * output's frames at the output size (what `backupTimelineCheck` counts). The re-timing comes first
 * when it thins frames out (speed ≥ 1; at 4× most frames go, and phone clips run at 30 fps or more),
 * so the frames `fps` drops are never turned, scaled or blurred. In slow motion `fps` repeats frames,
 * so a plain or cover piece re-times after the fit, which then scales each source frame once. A blur
 * piece always re-times first: the blur graph's `overlay` leaves the last frame without a duration,
 * and an `fps` after it drops that frame (and its repeats: 2 frames at 0.5×, 4 at 0.25×).
 */
function pieceVideo(k: number, seg: Segment, clip: ComposeClip, turn: Turn, out: Size): string {
  const retime = [
    ...(seg.speed !== 1 ? [`setpts=PTS/${num(seg.speed)}`] : []),
    ...(needsResample(seg) ? [`fps=${OUTPUT_FPS}`] : []),
  ];
  const filter = buildVideoFilter({ ...turn, crop: clip.crop, fit: clip.fit }, out);
  const retimeFirst = seg.speed >= 1 || filter.complex;
  const tail = [...(retimeFirst ? [] : retime), ...(seg.reverse ? ["reverse"] : [])];
  const input = `[${k}:v]${(retimeFirst ? retime : []).map((f) => `${f},`).join("")}`;
  const end = `${tail.map((f) => `,${f}`).join("")}[v${k}]`;
  if (!filter.complex) return `${input}${filter.graph}${end}`;
  // The blur graph reads [0:v] and ends at [v]: read this piece's input and make its labels its own.
  const graph = filter.graph
    .replace(/\[([a-z]+)\]/g, `[p${k}$1]`)
    .replace("[0:v]", input)
    .replace(/\[p\d+v\]$/, "");
  return graph + end;
}

/**
 * The piece's sound as `[a{k}]`, exactly as long as the piece plays: backwards for reverse, the speed
 * with pitch kept (`atempo`), 48 kHz stereo. Silence for a clip without sound.
 */
function pieceSound(k: number, seg: Segment, clip: ComposeClip): string {
  const length = secs(seg.outEnd - seg.outStart);
  if (!clip.info.hasAudio) return `anullsrc=r=${SOUND_RATE}:cl=stereo,atrim=duration=${length}[a${k}]`;
  const steps = [
    ...(seg.reverse ? ["areverse"] : []),
    ...atempoChain(seg.speed).map((f) => `atempo=${num(f)}`),
    NORMALISE_SOUND,
    `atrim=duration=${length}`,
    `apad=whole_dur=${length}`,
  ];
  return `[${k}:a]${steps.join(",")}[a${k}]`;
}

/**
 * Fade filters for the window, on whole-output time: fade-in from output 0, fade-out to `totalSec`,
 * each only when it reaches into the window. ffmpeg's fades can't start before a stream's 0, so a window
 * that doesn't start at 0 is moved to its whole-output time around them, and back.
 */
function fades(timeline: TimelineJob, kind: "fade" | "afade", setpts: "setpts" | "asetpts"): string[] {
  const { window, totalSec, fadeInSec, fadeOutSec } = timeline;
  const out: string[] = [];
  if (fadeInSec > 0 && window.start < fadeInSec) out.push(`${kind}=t=in:st=0:d=${secs(fadeInSec)}`);
  if (fadeOutSec > 0 && window.end > totalSec - fadeOutSec) {
    out.push(`${kind}=t=out:st=${secs(totalSec - fadeOutSec)}:d=${secs(fadeOutSec)}`);
  }
  if (out.length === 0 || window.start === 0) return out;
  const shift = secs(window.start);
  return [`${setpts}=PTS+${shift}/TB`, ...out, `${setpts}=PTS-${shift}/TB`];
}

/**
 * ffmpeg command for a timeline's window. Each windowed segment of at least one output frame
 * (`backupPieces`) is its own input, seeked with `-ss`/`-t`
 * (clip-relative, as ffmpeg's `-ss` is relative to the file's start time), so several inputs may read the
 * same file. `inPaths[i]` is clip i. Every piece is fitted to the plan size and re-timed, the pieces are
 * joined with `concat`, then the overlay (input `overlayPath`, one picture the size of the output), the
 * fades, and the volume (limited above 1). `edits` gives the user's turn and flips, which apply to every
 * clip; each clip's crop and fit come from the timeline. With `plan.audioBps` 0 there is no sound at all.
 */
export function buildTimelineArgs(a: {
  inPaths: string[];
  overlayPath: string | null;
  outPath: string;
  timeline: TimelineJob;
  plan: EncodePlan;
  edits: Turn;
  container: Container;
}): string[] {
  const { timeline, plan } = a;
  const pieces = backupPieces(timeline);
  if (pieces.length === 0) throw new Error("The timeline has no video in this window.");
  const withAudio = plan.audioBps > 0;
  const size = { width: plan.width, height: plan.height };
  // Only the turn and flips: a full `FrameEdits` carries clip 1's crop and fit, not every clip's.
  const turn: Turn = { rotate: a.edits.rotate, flipH: a.edits.flipH, flipV: a.edits.flipV };

  const graph: string[] = [];
  pieces.forEach((seg, k) => {
    const clip = timeline.clips[seg.clip];
    graph.push(pieceVideo(k, seg, clip, turn, size));
    if (withAudio) graph.push(pieceSound(k, seg, clip));
  });

  // The overlay picture is the input after the pieces; `overlay` repeats it on every frame.
  const video = [...(a.overlayPath ? ["overlay=0:0"] : []), ...fades(timeline, "fade", "setpts")];
  const sound = [
    ...(timeline.volume !== 1 ? [`volume=${num(timeline.volume)}`] : []),
    // Alimiter's own auto level would lift the limited peaks back to full scale.
    ...(timeline.volume > 1 ? [`alimiter=limit=${LIMIT}:level=0`] : []),
    ...fades(timeline, "afade", "asetpts"),
  ];
  const joined = pieces.map((_, k) => `[v${k}]${withAudio ? `[a${k}]` : ""}`).join("");
  const outs = (video.length ? "[cv]" : "[vout]") + (withAudio ? (sound.length ? "[ca]" : "[aout]") : "");
  graph.push(`${joined}concat=n=${pieces.length}:v=1:a=${withAudio ? 1 : 0}${outs}`);
  if (video.length) graph.push(`[cv]${a.overlayPath ? `[${pieces.length}:v]` : ""}${video.join(",")}[vout]`);
  if (withAudio && sound.length) graph.push(`[ca]${sound.join(",")}[aout]`);

  return [
    "-hide_banner",
    ...pieces.flatMap((seg) => ["-ss", secs(seg.srcStart), "-t", secs(seg.srcEnd - seg.srcStart), "-i", a.inPaths[seg.clip]]),
    ...(a.overlayPath ? ["-i", a.overlayPath] : []),
    "-filter_complex", graph.join(";"),
    "-map", "[vout]",
    ...(withAudio ? ["-map", "[aout]"] : []),
    // Normal-speed pieces keep each frame's own timing; re-timed ones are already 30 fps.
    "-fps_mode", "passthrough",
    ...encoderArgs(plan, a.container),
    "-y", a.outPath,
  ];
}

function hmsToSeconds(h: string, m: string, s: string): number {
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

/** Encoded position in seconds from an ffmpeg progress log line, or null. */
export function parseFfmpegTime(line: string): number | null {
  const m = /time=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(line);
  return m ? hmsToSeconds(m[1], m[2], m[3]) : null;
}

function toRotation(clockwiseDegrees: number): Rotation {
  const r = (((Math.round(clockwiseDegrees / 90) * 90) % 360) + 360) % 360;
  return r as Rotation;
}

/** Read clip basics from the log of `ffmpeg -i <file>`. Null when there's no video stream. */
export function parseFfmpegProbe(log: string): Omit<VideoInfo, "readableByMediabunny"> | null {
  const video = /Stream #\d+:\d+.*?: Video: (\w+).*?[ ,](\d{2,5})x(\d{2,5})[ ,[]/.exec(log);
  if (!video) return null;

  // ffmpeg's Duration already excludes the start time, and its -ss is relative to it.
  const duration = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(log);
  const start = /Duration:[^\n]*?start:\s*(-?[\d.]+)/.exec(log);
  const audio = /Stream #\d+:\d+.*?: Audio: (\w+)/.exec(log);

  // displaymatrix gives the counter-clockwise angle; legacy `rotate` metadata is already clockwise.
  const matrix = /displaymatrix: rotation of (-?[\d.]+) degrees/.exec(log);
  const legacy = /rotate\s*:\s*(-?\d+)/.exec(log);
  const rotation = matrix ? toRotation(-Number(matrix[1])) : legacy ? toRotation(Number(legacy[1])) : 0;

  const size = displaySize({ width: Number(video[2]), height: Number(video[3]) }, rotation);
  return {
    durationSec: duration ? hmsToSeconds(duration[1], duration[2], duration[3]) : 0,
    startSec: start ? Number(start[1]) : 0,
    width: size.width,
    height: size.height,
    rotation,
    videoCodec: video[1],
    audioCodec: audio ? audio[1] : null,
    hasAudio: audio !== null,
  };
}

/** Same-origin paths of the self-hosted ffmpeg files (see scripts/copy-ffmpeg-assets.mjs). */
export function ffmpegAssetUrls(basePath: string): { coreURL: string; wasmURL: string; classWorkerURL: string } {
  return {
    coreURL: `${basePath}/ffmpeg/core/ffmpeg-core.js`,
    wasmURL: `${basePath}/ffmpeg/core/ffmpeg-core.wasm`,
    classWorkerURL: `${basePath}/ffmpeg/esm/worker.js`,
  };
}
