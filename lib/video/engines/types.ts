import type { EncodePlan } from "@/lib/video/bitrate";
import type { Segment } from "@/lib/video/compose-plan";
import type { CropRect, FitMode, FrameEdits } from "@/lib/video/frame";
import type { Rotation } from "@/lib/video/geometry";
import type { Container, ImageOverlay, TextOverlay, TrimRange } from "@/lib/video/recipe";

export type EngineId = "webcodecs" | "ffmpeg";

/**
 * What we know about an input clip. `width`/`height` are the display size (rotation applied).
 * `durationSec` is the clip's length; trims are relative to `startSec`, the first timestamp in the file.
 */
export interface VideoInfo {
  durationSec: number;
  startSec: number;
  width: number;
  height: number;
  rotation: Rotation;
  videoCodec: string | null;
  audioCodec: string | null;
  hasAudio: boolean;
  /** Whether Mediabunny can read the container (the fast engine needs this). */
  readableByMediabunny: boolean;
}

export type SupportCheck = { ok: true } | { ok: false; reason: string; smallerMayWork?: boolean };

/** One clip of a timeline, with its own crop (in the turned and flipped picture) and fit into the output frame. */
export interface ComposeClip {
  file: File;
  info: VideoInfo;
  crop: CropRect | null;
  fit: FitMode | null;
}

/**
 * A timeline encode: merge, speed, reverse, loop, fades and text/watermark. `segments` cover the whole
 * output (`buildSegments`); an engine writes only `window` (output seconds), so fades use `totalSec`.
 */
export interface TimelineJob {
  clips: ComposeClip[];
  segments: Segment[];
  totalSec: number;
  window: TrimRange;
  volume: number;
  fadeInSec: number;
  fadeOutSec: number;
  text: TextOverlay | null;
  watermark: ImageOverlay | null;
}

/** One encode pass. Engines reject with `ExportCanceledError` when `signal` aborts. */
export interface EncodeJob {
  file: File;
  info: VideoInfo;
  trim: TrimRange | null;
  plan: EncodePlan;
  edits: FrameEdits;
  container: Container;
  /**
   * Null for a plain recipe. With a timeline, the clips, their ranges, crops and fits come from it, and
   * `edits` supplies only the turn and flips for every clip.
   */
  timeline: TimelineJob | null;
  signal: AbortSignal;
  onProgress(p: number): void;
  /** Reports the one-time download of an engine's binary, when it has one. */
  onEngineDownload?(loaded: number, total: number | null): void;
}

export interface VideoEngine {
  id: EngineId;
  /**
   * Cheap capability check before committing to this engine, for output in `container`; with a
   * timeline, for every clip in it.
   */
  precheck(info: VideoInfo, plan: EncodePlan, container: Container, timeline?: TimelineJob | null): Promise<SupportCheck>;
  /**
   * Produces an MP4 (H.264 + AAC, faststart) or a WebM (VP9 + Opus), upright and even-sized,
   * with the job's edits applied and honouring the plan.
   */
  encode(job: EncodeJob): Promise<Blob>;
}
