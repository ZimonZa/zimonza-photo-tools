import { saveAs } from "file-saver";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import type { VideoInfo } from "@/lib/video/engines/types";
import { isMobileDevice } from "@/lib/video/estimate";
import { ExportCanceledError } from "@/lib/video/errors";
import { remapCrop, type CropRect } from "@/lib/video/frame";
import { describeExportError, describeStudioStatus } from "@/lib/video/messages";
import { outputStem } from "@/lib/video/outputs/common";
import type { FrameFormat, GrabFrameOptions } from "@/lib/video/outputs/frame";
import { exportGif, GIF_OPTIONS, type GifOptions, type GifResult } from "@/lib/video/outputs/gif";
import { exportMp3, MP3_BITRATES, type Mp3Options } from "@/lib/video/outputs/mp3";
import { outputTimeInClip } from "@/lib/video/outputs/time-map";
import { applyPreset, PLATFORM_LIMITS, VIDEO_PRESETS, type PresetId } from "@/lib/video/presets";
import {
  BASE_RECIPE,
  clipsOf,
  EDIT_LIMITS,
  isTimelineRecipe,
  MB,
  withClips,
  type ClipEdit,
  type Container,
  type EditRecipe,
  type TrimRange,
} from "@/lib/video/recipe";
import { clipPlacement, clipToOutputTime, indexAfterMove, moveItem } from "@/lib/video/timeline";
import type {
  ExportOptions,
  ExportResult,
  ExportStatus,
  FallbackAnswer,
  FallbackQuestion,
  SamplePreview,
} from "@/lib/video/export";

/** Quiet time after the last edit before a quality sample starts. */
export const QUALITY_DEBOUNCE_MS = 1000;

const DEFAULT_TARGET_MB = 10;

export type ToolId = "trim" | "crop" | "size" | "rotate" | "speed" | "effects" | "text" | "sound";

/** What a video landing page (`/video/<tool>`) asks the editor to do with the file. */
export type VideoIntent = "compress" | "merge" | "split" | "gif" | "mp3" | "frame" | "convert";

/** The page the editor was opened from: its intent and output format, both optional. */
export interface VideoEntry {
  intent: VideoIntent | null;
  container: Container | null;
}

/** What a probe reports while it reads a file the fast reader can't: the switch to ffmpeg's reader and its download. */
export type ProbeStatus = Extract<ExportStatus, { phase: "probe-fallback" | "loading-engine" }>;

export type LoadState =
  | { kind: "empty" }
  /** `statusText` replaces "Reading the video…" while the backup reader is used (and downloaded). */
  | { kind: "probing"; file: File; statusText: string | null }
  | { kind: "preparing-preview"; file: File; info: VideoInfo }
  | { kind: "ready"; file: File; info: VideoInfo; previewUrl: string | null; proxy: boolean }
  | { kind: "error"; file: File; message: string };

/** What the export makes: a video (MP4 or WebM, `recipe.container`), an animated GIF, or the sound as an MP3. */
export type OutputFormat = "video" | "gif" | "mp3";

/** The export's format, and the GIF and MP3 choices (kept while another format is chosen). */
export interface OutputSettings {
  format: OutputFormat;
  /** One of `GIF_OPTIONS.fps`. */
  gifFps: number;
  /** One of `GIF_OPTIONS.widths`. */
  gifWidth: number;
  /** One of `MP3_BITRATES`. */
  mp3Kbps: number;
}

/** A finished file and the object URL its preview, Download and Share use. */
export interface OutputFile {
  blob: Blob;
  fileName: string;
  url: string;
  /** Its length in seconds (a video part); null when not known. */
  durationSec: number | null;
}

/** What an export made, before its object URLs. */
interface MadeOutput {
  format: OutputFormat;
  files: Omit<OutputFile, "url">[];
  picture: { width: number; height: number } | null;
}

/** Where a clip after the first stands: being read, its preview being made, ready, or unusable. */
export type ClipStatus = "probing" | "preparing-preview" | "ready" | "error";

/** One of clips 2..n of a merge, read like `openFile`. Its file, trim and crop are in `recipe.moreClips`. */
export interface ClipState {
  /** Unique within the store: the clip strip's key. */
  id: number;
  file: File;
  /** Null until the clip has been read (and when it couldn't be). */
  info: VideoInfo | null;
  status: ClipStatus;
  /** What the preview plays: the file itself, or a low-res copy when `proxy`; null when neither plays. */
  proxyUrl: string | null;
  proxy: boolean;
  /** Why the clip can't be used, in plain words; null unless `status` is "error". */
  error: string | null;
}

/** Any clip, clip 1 included, in play order with its own trim and crop (see `orderedClips`). */
export interface OrderedClip extends ClipState {
  trim: TrimRange | null;
  crop: CropRect | null;
}

export type ExportState =
  | { kind: "idle" }
  | {
      kind: "running";
      statusText: string;
      /** The current pass's progress, 0..1; every pass starts again from 0. */
      progress: number;
      /** Which encoding pass is running (a target size can take several); 0 until encoding starts. */
      attempt: number;
      startedAt: number;
      /**
       * When the current pass started encoding: at its "encoding" status, or at its first progress
       * after an engine download it waited for. The time-left guess divides this pass's time only.
       */
      passStartedAt: number;
      /** The slow-engine question while it waits for an answer (with `mp4Instead` when MP4 is offered). */
      confirm: FallbackQuestion | null;
      /** A split export: the part being made (1-based) and how many there are. */
      part?: { index: number; count: number };
    }
  | DoneState
  | { kind: "error"; message: string; hint?: string };

/** A finished export. */
export interface DoneState {
  kind: "done";
  format: OutputFormat;
  /** Every file made, in order: the parts of a split, else the one file. */
  files: OutputFile[];
  /** The picture's size; null for an MP3. */
  picture: { width: number; height: number } | null;
  /** "Download all (ZIP)" is being made, and why the last one failed. */
  zipping: boolean;
  zipError: string | null;
}

/** The Save frame dialog: the frame's time in the output, the photo's format, and its grab. */
export interface FrameState {
  atSec: number;
  format: FrameFormat;
  /** Running (progress and the slow-engine question as an export's), the photo, or why it failed. */
  job:
    | Extract<ExportState, { kind: "running" }>
    | { kind: "done"; file: OutputFile; width: number; height: number }
    | { kind: "error"; message: string; hint?: string };
}

export interface QualityState {
  enabled: boolean;
  mode: "original" | "compressed";
  status: "idle" | "working" | "ready" | "unavailable";
  url: string | null;
  estimatedBytes: number | null;
}

/** A user-initiated seek; `id` changes on every call, so seeking to the same time twice still moves the video. */
export interface SeekRequest {
  time: number;
  id: number;
}

export interface VideoStoreDeps {
  /**
   * Read the file's details; says when it falls back to ffmpeg's reader and how that one's download goes.
   * `signal` aborts when the clip is closed or replaced, so ffmpeg's reader stops.
   */
  probe(file: File, onStatus: (s: ProbeStatus) => void, signal: AbortSignal): Promise<VideoInfo>;
  canPlay(file: File): Promise<boolean>;
  makeProxy(file: File, info: VideoInfo, signal: AbortSignal): Promise<Blob | null>;
  exportVideo(recipe: EditRecipe, options: ExportOptions): Promise<ExportResult>;
  exportGif(recipe: EditRecipe, options: GifOptions): Promise<GifResult>;
  exportMp3(recipe: EditRecipe, options: Mp3Options): Promise<{ blob: Blob; fileName: string }>;
  grabFrame(
    recipe: EditRecipe,
    atOutputSec: number,
    format: FrameFormat,
    options: GrabFrameOptions
  ): Promise<{ blob: Blob; fileName: string; width: number; height: number }>;
  /** One ZIP of the parts (`zipParts`). */
  zipParts(parts: readonly { blob: Blob; fileName: string }[]): Promise<Blob>;
  /** Hands a file to the browser's download (file-saver's `saveAs`). */
  saveFile(blob: Blob, fileName: string): Promise<void>;
  previewSample(recipe: EditRecipe, atSec: number, options: { signal?: AbortSignal }): Promise<SamplePreview | null>;
  objectUrl(b: Blob | File): string;
  revoke(url: string): void;
  isMobile(): boolean;
  now(): number;
}

export type RecipeEdits = Omit<EditRecipe, "file">;

export interface VideoState {
  load: LoadState;
  recipe: RecipeEdits;
  presetId: PresetId;
  /** The last target size in MB, from the Form upload field or the export view; Form upload starts from it. */
  targetMb: number;
  tool: ToolId;
  /** Where the clip was last paused, looped or sought. Quality samples start here. */
  playhead: number;
  /** The video's live time for the timeline; changes while playing and never restarts a quality sample. */
  currentTime: number;
  seekRequest: SeekRequest;
  quality: QualityState;
  exportState: ExportState;
  /**
   * Why the size typed in the Size panel can't be used (it never reaches the recipe). While set,
   * the estimate line shows it and Export stays disabled.
   */
  sizeDraftError: string | null;
  /** The landing page's intent and format. Opening a file applies the format; `reset` keeps it. */
  entry: VideoEntry;
  /** What the export makes; a new file starts again from a video (or the page's format). */
  output: OutputSettings;
  /** The Save frame dialog, while open. */
  frame: FrameState | null;
  /** Clips 2..n of a merge in play order, in step with `recipe.moreClips`. Clip 1 is `load`. */
  clips: ClipState[];
  /**
   * Files opened with `openFile` so far. Per-file UI (a landing page's first tool) keys on it:
   * moving or removing clip 1 changes `load.file` but is not a new file.
   */
  openCount: number;
  /** Clip 1's id (the others carry theirs). */
  firstClipId: number;
  /** The clip the Trim and Crop tools edit and the preview shows: its index in play order, 0 = clip 1. */
  activeClip: number;

  openFile(file: File): Promise<void>;
  reset(): void;
  /**
   * Add clips after the last one and read each like `openFile`, one after another. Files past
   * `EDIT_LIMITS.maxClips` clips in all are left out; one that isn't a video or can't be read gets a
   * plain error on its own clip. Needs clip 1 to be ready.
   */
  addClips(files: File[]): Promise<void>;
  /** Remove a clip (index in play order), stopping its reading and revoking its preview. Never the last clip, nor clip 1 while clip 2 isn't ready. */
  removeClip(index: number): void;
  /**
   * Move a clip to another place in play order; its trim and crop go with it, and the selection stays
   * on the clip it was on. Clip 1 can move too, as long as the clip that becomes first is ready.
   */
  moveClip(from: number, to: number): void;
  /** Make a clip the active one; the playhead goes to the start of its trim (its own time). */
  selectClip(index: number): void;
  /** The active clip's trim (null = the whole clip); marks the preset Custom like any edit. */
  setTrim(trim: TrimRange | null): void;
  /** The active clip's crop, in its display px after the turn; marks the preset Custom like any edit. */
  setCrop(crop: CropRect | null): void;
  /**
   * Edit the recipe by hand; marks the preset Custom. Rotate/flip changes keep an existing crop on the
   * same picture area. A target size set here (the export view) becomes `targetMb` too. Timeline
   * edits (speed, loop, volume) are kept within `EDIT_LIMITS`.
   */
  updateRecipe(patch: Partial<RecipeEdits>): void;
  choosePreset(id: PresetId): void;
  setTargetMb(mb: number): void;
  setSizeDraftError(message: string | null): void;
  setTool(t: ToolId): void;
  /** The editor's page says what it is for (set on mount, for the next file opened). */
  setEntry(entry: VideoEntry): void;
  /** Choose the export's format or a GIF/MP3 setting; the others stay. */
  setOutput(patch: Partial<OutputSettings>): void;
  /**
   * The player reports where the video paused or looped. Use `seek` to move the video. The time it
   * already holds changes nothing, so a short loop wrapping to its start keeps its quality sample.
   */
  setPlayhead(t: number): void;
  /** Move the video (and the playhead) to `t`; the preview seeks on every call, even to the same time. */
  seek(t: number): void;
  /** The player reports its live time. */
  reportTime(t: number): void;
  setQualityEnabled(on: boolean): void;
  setPreviewMode(m: "original" | "compressed"): void;
  /**
   * The export view or Save frame covers the preview, or the editor is gone (true), or the preview
   * shows again (false). While covered no quality sample is made; one in progress stops, and
   * uncovering schedules a fresh one.
   */
  setPreviewSuspended(on: boolean): void;
  /** Export the current recipe as `output` says. A muted recipe can't make an MP3, so that does nothing. */
  startExport(): Promise<void>;
  cancelExport(): void;
  /**
   * Answer the slow-engine question. "mp4" (offered for WebM the fast engine can't make) also turns
   * the recipe MP4, so the editor shows what is being made and a re-export doesn't ask again.
   */
  answerFallback(answer: FallbackAnswer): void;
  /** Close the result (or error) and revoke its files' URLs. */
  closeResult(): void;
  /** Zip every part of the result and save the ZIP as `<name>-zimonza.zip`. */
  downloadZip(): Promise<void>;
  /**
   * Open Save frame on the frame under the playhead (the active clip's frame, at its time in the
   * merged output) and grab it as a JPEG. Does nothing until every clip is read, or while an export runs.
   */
  openFrame(): void;
  /** Grab the same frame again in `format`; the last photo's URL is revoked. */
  setFrameFormat(format: FrameFormat): void;
  /** Close Save frame: a running grab stops and the photo's URL is revoked. */
  closeFrame(): void;
}

/** Real engines; export.ts pulls in the encoders, so it is only imported when an export or sample runs. */
export const defaultDeps: VideoStoreDeps = {
  probe: async (file, onStatus, signal) =>
    (await import("@/lib/video/export")).probeVideo(file, {
      signal,
      onFallback: (reason) => onStatus({ phase: "probe-fallback", reason }),
      onEngineDownload: (loadedBytes, totalBytes) => onStatus({ phase: "loading-engine", engine: "ffmpeg", loadedBytes, totalBytes }),
    }),
  canPlay: async (file) => (await import("@/lib/video/playback")).canPlayNatively(file),
  makeProxy: async (file, info, signal) => (await import("@/lib/video/playback")).makePreviewProxy(file, info, signal),
  exportVideo: async (recipe, options) => (await import("@/lib/video/export")).exportVideo(recipe, options),
  // The outputs load the export pipeline and their encoders themselves, on first use.
  exportGif: (recipe, options) => exportGif(recipe, options),
  exportMp3: (recipe, options) => exportMp3(recipe, options),
  grabFrame: async (recipe, at, format, options) => (await import("@/lib/video/outputs/frame")).grabFrame(recipe, at, format, options),
  zipParts: async (parts) => (await import("@/lib/video/zip-parts")).zipParts(parts),
  // Static: file-saver is CommonJS, and a dynamic import of it has no `saveAs` in the browser bundle.
  saveFile: async (blob, fileName) => saveAs(blob, fileName),
  previewSample: async (recipe, atSec, options) => (await import("@/lib/video/export")).previewSample(recipe, atSec, options),
  objectUrl: (b) => URL.createObjectURL(b),
  revoke: (url) => URL.revokeObjectURL(url),
  isMobile: isMobileDevice,
  now: () => Date.now(),
};

/**
 * Whether `next` differs from `prev` in nothing but the fit of the same exact frame. Choosing Crop
 * to fill or Blurred background keeps a preset's size and format, so it keeps the preset's name.
 */
function onlyFitChanged(prev: RecipeEdits, next: RecipeEdits): boolean {
  const a = prev.frame;
  const b = next.frame;
  if (a.kind !== "exact" || b.kind !== "exact" || a.width !== b.width || a.height !== b.height) return false;
  return (Object.keys(next) as (keyof RecipeEdits)[]).every((k) => k === "frame" || next[k] === prev[k]);
}

function describeProbeError(e: unknown): string {
  return e instanceof Error && e.message ? e.message : "Couldn't read this video.";
}

const NOT_A_VIDEO = "That file isn't a video.";

/** False only when the browser says the file is something else; a file with no type (or a generic one) gets read. */
function mayBeVideo(file: File): boolean {
  return file.type === "" || file.type === "application/octet-stream" || file.type.startsWith("video/");
}

type ClipsSlice = Pick<VideoState, "load" | "recipe" | "clips" | "firstClipId">;

/** Every clip in play order with its own trim and crop: clip 1 (from `load`), then `clips`. Empty until clip 1 is ready. */
export function orderedClips(s: ClipsSlice): OrderedClip[] {
  if (s.load.kind !== "ready") return [];
  const { file, info, previewUrl, proxy } = s.load;
  const edits = clipsOf({ ...s.recipe, file });
  const first: ClipState = { id: s.firstClipId, file, info, status: "ready", proxyUrl: previewUrl, proxy, error: null };
  return [first, ...s.clips].map((clip, i) => ({ ...clip, trim: edits[i]?.trim ?? null, crop: edits[i]?.crop ?? null }));
}

/** The clip the Trim and Crop tools edit and the preview shows; null until clip 1 is ready. */
export function activeClipOf(s: ClipsSlice & Pick<VideoState, "activeClip">): OrderedClip | null {
  return orderedClips(s)[s.activeClip] ?? null;
}

/** Whether `moveClip(from, to)` would move anything: both in range, and the clip that ends up first is ready. */
export function canMoveClip(clips: readonly Pick<ClipState, "status">[], from: number, to: number): boolean {
  if (from === to || !clips[from] || !clips[to]) return false;
  const first = to === 0 ? from : from === 0 ? 1 : 0;
  return clips[first].status === "ready";
}

/** Whether `removeClip(index)` would remove it: never the only clip, nor clip 1 while clip 2 isn't ready. */
export function canRemoveClip(clips: readonly Pick<ClipState, "status">[], index: number): boolean {
  if (clips.length < 2 || !clips[index]) return false;
  return index !== 0 || clips[1].status === "ready";
}

/** What `planOutput` needs for the whole video, or why it can't be planned yet (a clip still being read, or unreadable). */
export type PlanInputs =
  | { ready: true; info: VideoInfo; recipe: EditRecipe; moreInfos: VideoInfo[] }
  | { ready: false; message: string };

/** The planner's inputs for every clip in order; null until clip 1 is ready. */
export function planInputsOf(s: Pick<VideoState, "load" | "recipe" | "clips">): PlanInputs | null {
  if (s.load.kind !== "ready") return null;
  const waiting = s.clips.findIndex((c) => c.status !== "ready" || !c.info);
  if (waiting >= 0) {
    const n = waiting + 2;
    return s.clips[waiting].status === "error"
      ? { ready: false, message: `Clip ${n} can't be read. Remove it to export.` }
      : { ready: false, message: `Reading clip ${n}…` };
  }
  const moreInfos = s.clips.map((c) => c.info).filter((info): info is VideoInfo => info !== null);
  return { ready: true, info: s.load.info, recipe: { ...s.recipe, file: s.load.file }, moreInfos };
}

const clampTo = (n: number, lo: number, hi: number, fallback: number) =>
  Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : fallback;

/** The timeline edits in `patch` kept within `EDIT_LIMITS`; other fields pass through. */
function withinLimits(patch: Partial<RecipeEdits>): Partial<RecipeEdits> {
  const out = { ...patch };
  if (out.speed !== undefined) out.speed = clampTo(out.speed, EDIT_LIMITS.minSpeed, EDIT_LIMITS.maxSpeed, BASE_RECIPE.speed);
  if (out.loop !== undefined) out.loop = Math.round(clampTo(out.loop, 1, EDIT_LIMITS.maxLoop, BASE_RECIPE.loop));
  if (out.volume !== undefined) out.volume = clampTo(out.volume, 0, EDIT_LIMITS.maxVolume, BASE_RECIPE.volume);
  return out;
}

type RunningState = Extract<ExportState, { kind: "running" }>;

/** What a job runs with: its cancel signal, and where its progress, status and slow-engine question go. */
type JobHooks = Required<Pick<ExportOptions, "signal" | "onProgress" | "onStatus" | "confirmFallback">>;

/** How a job ended: with a value, with an error (a cancel is `ExportCanceledError`), or dropped. */
type JobOutcome<T> = { kind: "done"; value: T } | { kind: "failed"; error: unknown } | { kind: "dropped" };

/** A job's running state as it starts. */
const startingState = (now: number): RunningState => ({
  kind: "running",
  statusText: "Starting…",
  progress: 0,
  attempt: 0,
  startedAt: now,
  passStartedAt: now,
  confirm: null,
});

/**
 * A cancellable job that reports like an export (progress, status lines, the slow-engine question):
 * the export itself, or a frame grab. `patch` updates its running state and must ignore a job that
 * isn't running. One run at a time; a new run or `drop` makes the last one's late reports stale.
 */
function createJob(now: () => number, patch: (p: Partial<RunningState>) => void) {
  let run = 0;
  let abort: AbortController | null = null;
  let resolveQuestion: ((answer: FallbackAnswer) => void) | null = null;

  const answer = (a: FallbackAnswer) => {
    const resolve = resolveQuestion;
    if (!resolve) return;
    resolveQuestion = null;
    patch({ confirm: null });
    resolve(a);
  };
  /** Stop the job for good: like `cancel`, and its late results are ignored. */
  const drop = () => {
    run++;
    resolveQuestion?.("cancel");
    resolveQuestion = null;
    abort?.abort();
    abort = null;
  };

  return {
    /** The slow-engine question is waiting for an answer. */
    asking: () => resolveQuestion !== null,
    answer,
    /** Ask the running job to stop: an open question is answered "cancel" and its signal aborts. */
    cancel() {
      answer("cancel");
      abort?.abort();
    },
    drop,
    /** Run `work`; a run still going is dropped first. */
    async run<T>(work: (hooks: JobHooks) => Promise<T>): Promise<JobOutcome<T>> {
      drop();
      const current = run;
      const live = () => current === run;
      const controller = new AbortController();
      abort = controller;
      // A pass can wait for the backup engine's download; its first progress after that puts the
      // pass's own line back and starts its clock.
      let passText: string | null = null;
      let downloading = false;
      try {
        const value = await work({
          signal: controller.signal,
          onProgress: (progress) => {
            if (!live()) return;
            if (!downloading) return patch({ progress });
            downloading = false;
            patch({ progress, passStartedAt: now(), ...(passText ? { statusText: passText } : {}) });
          },
          onStatus: (status) => {
            if (!live()) return;
            const statusText = describeStudioStatus(status);
            downloading = status.phase === "loading-engine";
            // A new part starts its passes again: no pass yet, 0%, and its own clock.
            if (status.phase === "part")
              return patch({ statusText, part: { index: status.index, count: status.count }, progress: 0, attempt: 0, passStartedAt: now() });
            if (status.phase !== "encoding") return patch({ statusText });
            passText = statusText;
            patch({ statusText, attempt: status.attempt, progress: 0, passStartedAt: now() });
          },
          confirmFallback: (confirm) =>
            new Promise<FallbackAnswer>((resolve) => {
              if (!live()) return resolve("cancel");
              resolveQuestion?.("cancel");
              resolveQuestion = resolve;
              patch({ confirm });
            }),
        });
        if (!live()) return { kind: "dropped" };
        return controller.signal.aborted ? { kind: "failed", error: new ExportCanceledError() } : { kind: "done", value };
      } catch (error) {
        return live() ? { kind: "failed", error } : { kind: "dropped" };
      } finally {
        if (live()) {
          resolveQuestion?.("cancel");
          resolveQuestion = null;
          abort = null;
        }
      }
    },
  };
}

/** The error state for a failed job, or idle when it was cancelled. */
function failedState(error: unknown, targetBytes: number | null): ExportState {
  const described = describeExportError(error, targetBytes);
  return described
    ? { kind: "error", message: described.message, ...(described.hint ? { hint: described.hint } : {}) }
    : { kind: "idle" };
}

/** A new clip's output: a video, with the GIF and MP3 defaults (MP3 at its best quality). */
const defaultOutput = (): OutputSettings => ({
  format: "video",
  gifFps: GIF_OPTIONS.defaultFps,
  gifWidth: GIF_OPTIONS.defaultWidth,
  mp3Kbps: Math.max(...MP3_BITRATES),
});

/**
 * What the landing page sets up for each new file: a format page's container, Compress's target
 * size, Split's WhatsApp Status parts, and To GIF / To MP3's output format.
 */
function entryChoices(
  entry: VideoEntry,
  defaults: { recipe: RecipeEdits; output: OutputSettings; targetMb: number }
): { recipe: RecipeEdits; output: OutputSettings } {
  const recipe = { ...defaults.recipe, ...(entry.container ? { container: entry.container } : {}) };
  const output = { ...defaults.output };
  if (entry.intent === "compress") recipe.size = { kind: "target", bytes: Math.round(defaults.targetMb * MB) };
  if (entry.intent === "split") recipe.splitSec = PLATFORM_LIMITS.whatsappStatusSeconds;
  if (entry.intent === "gif" || entry.intent === "mp3") output.format = entry.intent;
  return { recipe, output };
}

/** Build the editor store. Tests pass fake deps. */
export function createVideoStore(deps: VideoStoreDeps): UseBoundStore<StoreApi<VideoState>> {
  let sampleTimer: ReturnType<typeof setTimeout> | null = null;
  let sampleAbort: AbortController | null = null;
  let sampleRun = 0;
  let loadRun = 0;
  let probeAbort: AbortController | null = null;
  let proxyAbort: AbortController | null = null;
  let seekId = 0;
  let previewSuspended = false;
  let nextClipId = 1;
  /** Reading of clips 2..n still going on, by clip id (a probe, then maybe a proxy). */
  const clipWork = new Map<number, AbortController>();

  const initialQuality = (enabled: boolean, mode: QualityState["mode"] = "original"): QualityState => ({
    enabled,
    mode,
    status: "idle",
    url: null,
    estimatedBytes: null,
  });

  return create<VideoState>((set, get) => {
    const exportJob = createJob(deps.now, (patch) =>
      set((s) => (s.exportState.kind === "running" ? { exportState: { ...s.exportState, ...patch } } : s))
    );
    const frameJob = createJob(deps.now, (patch) =>
      set((s) => (s.frame?.job.kind === "running" ? { frame: { ...s.frame, job: { ...s.frame.job, ...patch } } } : s))
    );
    /** An export or a frame grab is using the engines; samples wait. */
    const busy = () => get().exportState.kind === "running" || get().frame?.job.kind === "running";

    /** Stop any pending or running sample. */
    const stopSample = () => {
      if (sampleTimer) clearTimeout(sampleTimer);
      sampleTimer = null;
      sampleAbort?.abort();
      sampleAbort = null;
      sampleRun++;
    };

    const revokeSampleUrl = () => {
      const { url } = get().quality;
      if (url) deps.revoke(url);
    };

    /** The whole video's recipe, once every clip is ready. */
    const fullRecipe = (): EditRecipe | null => {
      const inputs = planInputsOf(get());
      return inputs?.ready ? inputs.recipe : null;
    };

    /**
     * Where the active clip's frame at `clipTime` (its own seconds) plays in the result: the clip's
     * place in a merge, then its trim, the speed and reverse. Null until the active clip is read.
     */
    const outputTimeAt = (recipe: EditRecipe, clipTime: number): number | null => {
      const { activeClip } = get();
      const clips = orderedClips(get());
      const active = clips[activeClip];
      if (!active?.info) return null;
      const timeline = clips.map((c) => ({ trim: c.trim, durationSec: c.info?.durationSec ?? 0 }));
      const { offsetSec } = clipPlacement(timeline, recipe, activeClip);
      return offsetSec + clipToOutputTime({ ...recipe, trim: active.trim }, active.info.durationSec, clipTime);
    };

    /**
     * Save frame's output time for the active clip's frame at `clipTime`, kept on a frame of that clip in
     * its first play: at the clip's edge, `outputTimeAt` can fall on the next clip's first frame (or the
     * next play's), or on the previous clip's last frame of the 30 fps grid.
     */
    const frameTimeAt = (inputs: Extract<PlanInputs, { ready: true }>, clipTime: number): number | null => {
      const atSec = outputTimeAt(inputs.recipe, clipTime);
      if (atSec === null) return null;
      try {
        return outputTimeInClip(inputs.recipe, [inputs.info, ...inputs.moreInfos], get().activeClip, atSec);
      } catch {
        return atSec; // An edit the export can't make: the grab itself fails with the export's message.
      }
    };

    /**
     * Where the sample starts: a timeline recipe's sample is placed in output time (where the
     * playhead's frame, in the active clip, plays in the result), a plain recipe's in clip time.
     */
    const sampleTime = (recipe: EditRecipe): number => {
      const { playhead } = get();
      return isTimelineRecipe(recipe) ? (outputTimeAt(recipe, playhead) ?? playhead) : playhead;
    };

    const runSample = async () => {
      const recipe = fullRecipe();
      if (!recipe || !get().quality.enabled || busy() || previewSuspended) return;
      const run = ++sampleRun;
      const controller = new AbortController();
      sampleAbort = controller;
      set((s) => ({ quality: { ...s.quality, status: "working" } }));
      let preview: SamplePreview | null = null;
      try {
        preview = await deps.previewSample(recipe, sampleTime(recipe), { signal: controller.signal });
      } catch {
        preview = null;
      }
      if (run !== sampleRun || controller.signal.aborted) return; // superseded
      sampleAbort = null;
      if (!preview) {
        revokeSampleUrl();
        set((s) => ({ quality: { ...s.quality, status: "unavailable", url: null, estimatedBytes: null } }));
        return;
      }
      revokeSampleUrl();
      set((s) => ({
        quality: { ...s.quality, status: "ready", url: deps.objectUrl(preview.blob), estimatedBytes: preview.estimatedBytes },
      }));
    };

    /** (Re)start the debounce; called after every change that affects the sample. */
    const scheduleSample = () => {
      stopSample();
      const { quality, load } = get();
      if (load.kind !== "ready" || busy() || previewSuspended) return;
      if (!quality.enabled) {
        if (quality.status === "working") set({ quality: { ...quality, status: "idle" } });
        return;
      }
      sampleTimer = setTimeout(() => {
        sampleTimer = null;
        void runSample();
      }, QUALITY_DEBOUNCE_MS);
    };

    /** Revoke the photo's URL, if Save frame has one. */
    const revokeFrame = (frame: FrameState | null) => {
      if (frame?.job.kind === "done") deps.revoke(frame.job.file.url);
    };

    /** Grab Save frame's photo (again): its time, in its format. */
    const grabFrame = async () => {
      const recipe = fullRecipe();
      const open = get().frame;
      if (!recipe || !open) return;
      revokeFrame(open);
      stopSample();
      set({ frame: { ...open, job: startingState(deps.now()) } });
      const outcome = await frameJob.run((hooks) => deps.grabFrame(recipe, open.atSec, open.format, hooks));
      const frame = get().frame;
      if (outcome.kind === "dropped" || !frame) return; // closed, or grabbing again
      if (outcome.kind === "done") {
        const { blob, fileName, width, height } = outcome.value;
        set({ frame: { ...frame, job: { kind: "done", file: { blob, fileName, url: deps.objectUrl(blob), durationSec: null }, width, height } } });
      } else {
        const failed = failedState(outcome.error, null);
        set({ frame: failed.kind === "error" ? { ...frame, job: failed } : null });
      }
      scheduleSample();
    };

    /** Revoke the URLs of a finished export's files. */
    const revokeResult = (state: ExportState) => {
      if (state.kind === "done") for (const f of state.files) deps.revoke(f.url);
    };

    const releaseClip = () => {
      loadRun++;
      // Cancel a running export or frame grab: answer an open question "no", abort, and make its late results stale.
      exportJob.drop();
      frameJob.drop();
      probeAbort?.abort();
      probeAbort = null;
      proxyAbort?.abort();
      proxyAbort = null;
      clipWork.forEach((work) => work.abort());
      clipWork.clear();
      stopSample();
      const { load, quality, exportState, clips } = get();
      if (load.kind === "ready" && load.previewUrl) deps.revoke(load.previewUrl);
      for (const clip of clips) if (clip.proxyUrl) deps.revoke(clip.proxyUrl);
      if (quality.url) deps.revoke(quality.url);
      revokeResult(exportState);
      revokeFrame(get().frame);
    };

    /** Runs the export `output` asks for: the video (every part), the GIF or the MP3. */
    const makeOutput = async (recipe: EditRecipe, output: OutputSettings, hooks: JobHooks): Promise<MadeOutput> => {
      switch (output.format) {
        case "gif": {
          const gif = await deps.exportGif(recipe, { fps: output.gifFps, width: output.gifWidth, ...hooks });
          return {
            format: "gif",
            files: [{ blob: gif.blob, fileName: gif.fileName, durationSec: null }],
            picture: { width: gif.width, height: gif.height },
          };
        }
        case "mp3": {
          const mp3 = await deps.exportMp3(recipe, { kbps: output.mp3Kbps, ...hooks });
          return { format: "mp3", files: [{ blob: mp3.blob, fileName: mp3.fileName, durationSec: null }], picture: null };
        }
        case "video": {
          const result: ExportResult = await deps.exportVideo(recipe, hooks);
          return {
            format: "video",
            files: result.parts.map((p) => ({ blob: p.blob, fileName: p.fileName, durationSec: p.endSec - p.startSec })),
            picture: { width: result.width, height: result.height },
          };
        }
      }
    };

    /** A finished export: every file with its own object URL. */
    const finished = (made: MadeOutput): DoneState => ({
      kind: "done",
      ...made,
      files: made.files.map((f) => ({ ...f, url: deps.objectUrl(f.blob) })),
      zipping: false,
      zipError: null,
    });

    /** Stop reading one clip (clip 1 has nothing left to read) and revoke its preview. */
    const releaseOne = (clip: OrderedClip) => {
      clipWork.get(clip.id)?.abort();
      clipWork.delete(clip.id);
      if (clip.proxyUrl) deps.revoke(clip.proxyUrl);
    };

    /** The playhead at the start of `clip`'s trim, its own time. */
    const playheadAtStart = (clip: OrderedClip): Pick<VideoState, "playhead" | "currentTime"> => {
      const t = clip.trim?.start ?? 0;
      return { playhead: t, currentTime: t };
    };

    /**
     * Store `ordered` (all clips, the first of them ready) as clip 1 (`load` and the recipe's
     * file/trim/crop) and clips 2..n, with `active` the active index. A new active clip starts at its
     * trim's start.
     */
    const commitOrder = (ordered: OrderedClip[], active: number) => {
      const [first, ...rest] = ordered;
      const info = first?.info;
      if (!info) return;
      const before = activeClipOf(get());
      const next = ordered[active];
      set((s) => {
        const { file: _file, ...recipe } = withClips(
          { ...s.recipe, file: first.file },
          ordered.map((c): ClipEdit => ({ file: c.file, trim: c.trim, crop: c.crop }))
        );
        return {
          load: { kind: "ready", file: first.file, info, previewUrl: first.proxyUrl, proxy: first.proxy },
          firstClipId: first.id,
          clips: rest.map(({ trim: _trim, crop: _crop, ...clip }) => clip),
          recipe,
          activeClip: active,
          ...(next && next.id !== before?.id ? playheadAtStart(next) : {}),
        };
      });
      scheduleSample();
    };

    /** Read clip `id` like `openFile` reads clip 1: probe, then play it directly or make a proxy. Stops when the clip goes. */
    const readClip = async (id: number, file: File, run: number) => {
      const alive = () => run === loadRun && get().clips.some((c) => c.id === id);
      const patch = (p: Partial<ClipState>) => set((s) => ({ clips: s.clips.map((c) => (c.id === id ? { ...c, ...p } : c)) }));
      if (!alive()) return;
      if (!mayBeVideo(file)) return patch({ status: "error", error: NOT_A_VIDEO });
      const controller = new AbortController();
      clipWork.set(id, controller);
      try {
        let info: VideoInfo;
        try {
          info = await deps.probe(file, () => {}, controller.signal);
        } catch (e) {
          if (alive()) patch({ status: "error", error: describeProbeError(e) });
          return;
        }
        if (!alive()) return;
        let playable = true;
        try {
          playable = await deps.canPlay(file);
        } catch {
          playable = false;
        }
        if (!alive()) return;
        let proxyUrl: string | null = null;
        let proxy = false;
        if (playable) {
          proxyUrl = deps.objectUrl(file);
        } else {
          patch({ status: "preparing-preview", info });
          let blob: Blob | null = null;
          try {
            blob = await deps.makeProxy(file, info, controller.signal);
          } catch {
            blob = null;
          }
          if (!alive()) return;
          if (blob) {
            proxyUrl = deps.objectUrl(blob);
            proxy = true;
          }
        }
        patch({ status: "ready", info, proxyUrl, proxy, error: null });
        // The last clip read makes the whole video plannable: a quality sample can start.
        scheduleSample();
      } finally {
        if (clipWork.get(id) === controller) clipWork.delete(id);
      }
    };

    /** Edit the active clip's trim or crop: clip 1's are the recipe's own, the others' in `moreClips`. */
    const editActiveClip = (patch: Partial<Pick<ClipEdit, "trim" | "crop">>) => {
      const { activeClip, recipe, updateRecipe } = get();
      if (activeClip === 0) return updateRecipe(patch);
      if (!recipe.moreClips[activeClip - 1]) return;
      updateRecipe({ moreClips: recipe.moreClips.map((c, i) => (i === activeClip - 1 ? { ...c, ...patch } : c)) });
    };

    const clipDefaults = (): Pick<
      VideoState,
      | "recipe"
      | "presetId"
      | "targetMb"
      | "tool"
      | "playhead"
      | "currentTime"
      | "exportState"
      | "sizeDraftError"
      | "output"
      | "frame"
      | "clips"
      | "activeClip"
    > => ({
      recipe: { ...BASE_RECIPE },
      presetId: "custom",
      targetMb: DEFAULT_TARGET_MB,
      tool: "trim",
      playhead: 0,
      currentTime: 0,
      exportState: { kind: "idle" },
      sizeDraftError: null,
      output: defaultOutput(),
      frame: null,
      clips: [],
      activeClip: 0,
    });

    return {
      load: { kind: "empty" },
      ...clipDefaults(),
      firstClipId: 0,
      openCount: 0,
      seekRequest: { time: 0, id: 0 },
      quality: initialQuality(!deps.isMobile()),
      entry: { intent: null, container: null },

      async openFile(file) {
        releaseClip();
        const run = loadRun;
        const defaults = clipDefaults();
        set({
          ...defaults,
          ...entryChoices(get().entry, defaults),
          firstClipId: nextClipId++,
          openCount: get().openCount + 1,
          load: { kind: "probing", file, statusText: null },
          quality: initialQuality(get().quality.enabled, get().quality.mode),
        });
        // A superseded probe (Cancel, another file) is aborted; until it stops it may still report, unheard.
        const onStatus = (status: ProbeStatus) => {
          if (run === loadRun) set({ load: { kind: "probing", file, statusText: describeStudioStatus(status) } });
        };
        const probing = new AbortController();
        probeAbort = probing;
        let info: VideoInfo;
        try {
          info = await deps.probe(file, onStatus, probing.signal);
        } catch (e) {
          if (run === loadRun) {
            probeAbort = null;
            set({ load: { kind: "error", file, message: describeProbeError(e) } });
          }
          return;
        }
        if (run !== loadRun) return;
        probeAbort = null;

        let previewUrl: string | null = null;
        let proxy = false;
        let playable = true;
        try {
          playable = await deps.canPlay(file);
        } catch {
          playable = false;
        }
        if (run !== loadRun) return;
        if (playable) {
          previewUrl = deps.objectUrl(file);
        } else {
          set({ load: { kind: "preparing-preview", file, info } });
          const controller = new AbortController();
          proxyAbort = controller;
          let blob: Blob | null = null;
          try {
            blob = await deps.makeProxy(file, info, controller.signal);
          } catch {
            blob = null;
          }
          if (run !== loadRun) return;
          proxyAbort = null;
          if (blob) {
            previewUrl = deps.objectUrl(blob);
            proxy = true;
          }
        }
        set({ load: { kind: "ready", file, info, previewUrl, proxy } });
        scheduleSample();
        if (get().entry.intent === "frame") get().openFrame();
      },

      reset() {
        releaseClip();
        set({ ...clipDefaults(), load: { kind: "empty" }, quality: initialQuality(get().quality.enabled, get().quality.mode) });
      },

      async addClips(files) {
        const { load, clips } = get();
        if (load.kind !== "ready") return;
        const room = EDIT_LIMITS.maxClips - 1 - clips.length;
        const added = files.slice(0, Math.max(0, room)).map(
          (file): ClipState => ({ id: nextClipId++, file, info: null, status: "probing", proxyUrl: null, proxy: false, error: null })
        );
        if (!added.length) return;
        const run = loadRun;
        set((s) => ({
          clips: [...s.clips, ...added],
          recipe: { ...s.recipe, moreClips: [...s.recipe.moreClips, ...added.map((c) => ({ file: c.file, trim: null, crop: null }))] },
        }));
        scheduleSample();
        for (const clip of added) await readClip(clip.id, clip.file, run);
      },

      removeClip(index) {
        const ordered = orderedClips(get());
        if (!canRemoveClip(ordered, index)) return;
        releaseOne(ordered[index]);
        const { activeClip } = get();
        const rest = ordered.filter((_, i) => i !== index);
        const active = activeClip > index ? activeClip - 1 : Math.min(activeClip, rest.length - 1);
        commitOrder(rest, active);
      },

      moveClip(from, to) {
        const ordered = orderedClips(get());
        if (!canMoveClip(ordered, from, to)) return;
        commitOrder(moveItem(ordered, from, to), indexAfterMove(get().activeClip, from, to));
      },

      selectClip(index) {
        const clip = orderedClips(get())[index];
        if (!clip || index === get().activeClip) return;
        set({ activeClip: index, ...playheadAtStart(clip) });
        scheduleSample();
      },

      setTrim: (trim) => editActiveClip({ trim }),

      setCrop: (crop) => editActiveClip({ crop }),

      updateRecipe(patch) {
        const { recipe, load } = get();
        const next: RecipeEdits = { ...recipe, ...withinLimits(patch) };
        const turned =
          next.rotate !== recipe.rotate || next.flipH !== recipe.flipH || next.flipV !== recipe.flipV;
        if (turned && next.crop && patch.crop === undefined && (load.kind === "ready" || load.kind === "preparing-preview")) {
          next.crop = remapCrop(
            next.crop,
            { width: load.info.width, height: load.info.height },
            { rotate: recipe.rotate, flipH: recipe.flipH, flipV: recipe.flipV },
            { rotate: next.rotate, flipH: next.flipH, flipV: next.flipV }
          );
        }
        // Clips 2..n keep their crops on the same part of their own pictures too.
        if (turned && patch.moreClips === undefined) {
          const { clips } = get();
          next.moreClips = next.moreClips.map((clip, i) => {
            const info = clips[i]?.info;
            if (!clip.crop || !info) return clip;
            const crop = remapCrop(
              clip.crop,
              { width: info.width, height: info.height },
              { rotate: recipe.rotate, flipH: recipe.flipH, flipV: recipe.flipV },
              { rotate: next.rotate, flipH: next.flipH, flipV: next.flipV }
            );
            return { ...clip, crop };
          });
        }
        // One target MB wherever it was typed, so a later Form upload starts from it, not from a stale one.
        const targetMb = patch.size?.kind === "target" ? patch.size.bytes / MB : get().targetMb;
        set({ recipe: next, presetId: onlyFitChanged(recipe, next) ? get().presetId : "custom", targetMb });
        scheduleSample();
      },

      choosePreset(id) {
        const preset = VIDEO_PRESETS.find((p) => p.id === id);
        if (!preset) return;
        const { recipe, targetMb } = get();
        const { file: _file, ...applied } = applyPreset({ ...recipe, file: undefined as unknown as File }, preset, targetMb);
        // A preset names a video destination (each is MP4), so it makes a video again.
        set((s) => ({ recipe: applied, presetId: id, ...(preset.container ? { output: { ...s.output, format: "video" as const } } : {}) }));
        scheduleSample();
      },

      setTargetMb(mb) {
        set({ targetMb: mb });
        if (get().presetId === "form") get().choosePreset("form");
      },

      setSizeDraftError: (sizeDraftError) => set({ sizeDraftError }),

      setTool: (tool) => set({ tool }),

      setEntry: (entry) => set({ entry }),

      setOutput: (patch) => set((s) => ({ output: { ...s.output, ...patch } })),

      setPlayhead(t) {
        if (t === get().playhead) return;
        set({ playhead: t });
        scheduleSample();
      },

      seek(t) {
        set({ playhead: t, currentTime: t, seekRequest: { time: t, id: ++seekId } });
        scheduleSample();
      },

      reportTime: (t) => set({ currentTime: t }),

      setQualityEnabled(on) {
        set((s) => ({ quality: { ...s.quality, enabled: on } }));
        if (!on) {
          stopSample();
          revokeSampleUrl();
          set((s) => ({ quality: { ...s.quality, status: "idle", url: null, estimatedBytes: null } }));
          return;
        }
        scheduleSample();
      },

      setPreviewMode: (mode) => set((s) => ({ quality: { ...s.quality, mode } })),

      setPreviewSuspended(on) {
        if (on === previewSuspended) return;
        previewSuspended = on;
        if (!on) return scheduleSample();
        stopSample();
        set((s) => (s.quality.status === "working" ? { quality: { ...s.quality, status: "idle" } } : s));
      },

      async startExport() {
        const recipe = fullRecipe();
        const { output } = get();
        if (!recipe || busy() || (output.format === "mp3" && recipe.muted)) return;
        stopSample();
        revokeResult(get().exportState);
        set((s) => ({
          quality: { ...s.quality, status: s.quality.status === "working" ? "idle" : s.quality.status },
          exportState: startingState(deps.now()),
        }));
        // Only a video uses the target size (a GIF and an MP3 are made at their own quality).
        const targetBytes = output.format === "video" && recipe.size.kind === "target" ? recipe.size.bytes : null;
        const outcome = await exportJob.run((hooks) => makeOutput(recipe, output, hooks));
        if (outcome.kind === "dropped") return; // superseded by a new clip
        set({ exportState: outcome.kind === "done" ? finished(outcome.value) : failedState(outcome.error, targetBytes) });
        scheduleSample();
      },

      cancelExport() {
        exportJob.cancel();
      },

      answerFallback(answer) {
        // A frame grab's window is always MP4, so only the export's question offers "mp4".
        if (frameJob.asking()) return frameJob.answer(answer);
        if (!exportJob.asking()) return;
        if (answer === "mp4") set((s) => ({ recipe: { ...s.recipe, container: "mp4" } }));
        exportJob.answer(answer);
      },

      openFrame() {
        // Every clip must be read: the frame is the merged video's, at the active clip's playhead.
        const inputs = planInputsOf(get());
        const atSec = inputs?.ready ? frameTimeAt(inputs, get().currentTime) : null;
        if (atSec === null || busy() || get().frame) return;
        set({ frame: { atSec, format: "jpeg", job: startingState(deps.now()) } });
        void grabFrame();
      },

      setFrameFormat(format) {
        const { frame } = get();
        if (!frame || (frame.format === format && frame.job.kind !== "error")) return;
        set({ frame: { ...frame, format } });
        void grabFrame();
      },

      closeFrame() {
        frameJob.drop();
        revokeFrame(get().frame);
        set({ frame: null });
        scheduleSample();
      },

      closeResult() {
        revokeResult(get().exportState);
        set({ exportState: { kind: "idle" } });
        scheduleSample();
      },

      async downloadZip() {
        const { exportState, load } = get();
        if (exportState.kind !== "done" || exportState.zipping || load.kind !== "ready") return;
        let shown: DoneState = { ...exportState, zipping: true, zipError: null };
        set({ exportState: shown });
        // The result can be closed (or replaced) while zipping; then the ZIP is dropped.
        const isShown = () => get().exportState === shown;
        const update = (patch: Partial<DoneState>) => {
          if (!isShown()) return;
          shown = { ...shown, ...patch };
          set({ exportState: shown });
        };
        try {
          const zip = await deps.zipParts(exportState.files);
          if (!isShown()) return;
          await deps.saveFile(zip, `${outputStem(load.file.name)}.zip`);
          update({ zipping: false });
        } catch (e) {
          update({ zipping: false, zipError: describeExportError(e, null)?.message ?? null });
        }
      },
    };
  });
}

/** The editor's store, wired to the real engines. */
export const useVideoStore = createVideoStore(defaultDeps);
