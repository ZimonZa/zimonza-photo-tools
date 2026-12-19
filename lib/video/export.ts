import {
  judgeAttempt,
  MAX_TARGET_ATTEMPTS,
  nextVideoBps,
  STEP_DOWN_SHORT_SIDES,
  videoCeilingBps,
  type EncodePlan,
} from "@/lib/video/bitrate";
import { buildSegments } from "@/lib/video/compose-plan";
import { estimateBackupSeconds, isMobileDevice } from "@/lib/video/estimate";
import type {
  ComposeClip,
  EngineId,
  EncodeJob,
  SupportCheck,
  TimelineJob,
  VideoEngine,
  VideoInfo,
} from "@/lib/video/engines/types";
import { scaleToShortSide, type Size } from "@/lib/video/geometry";
import {
  EngineUnsupportedError,
  ExportCanceledError,
  InvalidEditError,
  NoEngineError,
  TargetNotReachedError,
} from "@/lib/video/errors";
import { estimateBytes, planOutput, type OutputPlan } from "@/lib/video/plan-output";
import {
  clipsOf,
  isTimelineRecipe,
  outputFileName,
  type Container,
  type EditRecipe,
  type TrimRange,
} from "@/lib/video/recipe";

/** `part`: a split export is starting part `index` (1-based) of `count`; a one-part export never sends it. */
export type ExportStatus =
  | { phase: "probing" }
  | { phase: "probed"; info: VideoInfo }
  | { phase: "loading-engine"; engine: "ffmpeg"; loadedBytes: number; totalBytes: number | null }
  | { phase: "encoding"; engine: EngineId; attempt: number }
  | { phase: "smaller"; width: number; height: number; reason: string }
  | { phase: "probe-fallback"; reason: string }
  | { phase: "fallback"; reason: string; estimatedSec: number }
  | { phase: "part"; index: number; count: number };

/**
 * The question before a run on the slow backup engine. `mp4Instead`: the export is WebM, which the
 * fast engine can't make here, but it can make the same plan as MP4, so MP4 is offered first.
 */
export interface FallbackQuestion {
  reason: string;
  estimatedSec: number;
  mp4Instead?: true;
}

/** "continue": run on the backup engine. "mp4": export MP4 on the fast engine instead (only when offered). */
export type FallbackAnswer = "continue" | "mp4" | "cancel";

export interface ExportOptions {
  /** "auto" (default) prefers WebCodecs and falls back to ffmpeg once. A forced engine never falls back. */
  engine?: "auto" | EngineId;
  signal?: AbortSignal;
  /** Progress of the current pass, 0..1. */
  onProgress?(p: number): void;
  onStatus?(s: ExportStatus): void;
  /** Auto mode asks before every run on the slow backup engine; "cancel" cancels the export. */
  confirmFallback?(f: FallbackQuestion): Promise<FallbackAnswer>;
}

/** One output file. `startSec`/`endSec` are its window on the whole output's timeline. */
export interface ExportPart {
  blob: Blob;
  fileName: string;
  startSec: number;
  endSec: number;
}

export interface ExportResult {
  /** The first part's file (the only one without a split). */
  blob: Blob;
  fileName: string;
  /** Every output file in order; always at least one. Split parts are named `…-part1`, `…-part2`… */
  parts: ExportPart[];
  engine: EngineId;
  width: number;
  height: number;
  /** Encode passes over all parts. */
  attempts: number;
  steppedDown: boolean;
  elapsedMs: number;
  /** Clip 1's details. */
  info: VideoInfo;
}

type DownloadListener = (loaded: number, total: number | null) => void;

export interface ProbeOptions {
  /** Progress of the backup engine's one-time download, when its reader is needed. */
  onEngineDownload?: DownloadListener;
  /** Says why, when the fast reader fails and ffmpeg's is used instead. */
  onFallback?(reason: string): void;
  /** Only the fast reader: reject with `EngineUnsupportedError` instead of downloading ffmpeg's. */
  fastOnly?: boolean;
  /** Stops ffmpeg's reader (it rejects with `ExportCanceledError`); the fast reader is quick and ignores it. */
  signal?: AbortSignal;
}

export interface ExportDeps {
  probe(file: File, options?: ProbeOptions): Promise<VideoInfo>;
  engines: Record<EngineId, VideoEngine>;
  /** Defaults to `isMobileDevice`. */
  isMobile?: () => boolean;
}

/** Probe with the fast reader; when it can't read the file, say why and use ffmpeg's (unless `fastOnly`). */
export function createProbe(
  fast: (file: File) => Promise<VideoInfo>,
  full: (file: File, onEngineDownload?: DownloadListener, signal?: AbortSignal) => Promise<VideoInfo>
): ExportDeps["probe"] {
  return async (file, { onEngineDownload, onFallback, fastOnly = false, signal } = {}) => {
    try {
      return await fast(file);
    } catch (e) {
      const reason = `Fast engine can't read this file: ${e instanceof Error ? e.message : String(e)}`;
      if (fastOnly) throw new EngineUnsupportedError(reason);
      onFallback?.(reason);
      return full(file, onEngineDownload, signal);
    }
  };
}

/** Read a video's details with the default probe (the fast reader, then ffmpeg's); engines load on demand. */
export async function probeVideo(file: File, options?: ProbeOptions): Promise<VideoInfo> {
  return (await loadDefaultDeps()).probe(file, options);
}

/** Real engines, loaded only when an export actually runs. */
async function loadDefaultDeps(): Promise<ExportDeps> {
  const [wc, ff] = await Promise.all([import("@/lib/video/engines/webcodecs"), import("@/lib/video/engines/ffmpeg")]);
  return {
    probe: createProbe(wc.probeWithMediabunny, ff.probeWithFfmpeg),
    engines: { webcodecs: wc.webcodecsEngine, ffmpeg: ff.ffmpegEngine },
  };
}

interface EngineRun {
  blob: Blob;
  plan: EncodePlan;
  attempts: number;
}

/** One part's finished run and its output window. */
interface PartRun extends EngineRun {
  window: TrimRange;
}

interface Prepared {
  d: ExportDeps;
  /** Clip 1's details, trim, crop and fit. */
  info: VideoInfo;
  trim: TrimRange | null;
  crop: OutputPlan["crop"];
  fit: OutputPlan["fit"];
  /** Length of the whole output, over every part. */
  durationSec: number;
  /** Output windows, one per part (one covering everything without a split). */
  parts: TrimRange[];
  /** True when the composer must run (`isTimelineRecipe`); a split alone stays plain. */
  isTimeline: boolean;
  /** The timeline encode of one output window, or null for a plain recipe. */
  timelineFor: (window: TrimRange) => TimelineJob | null;
  base: Size;
  sourceBps: number | null;
  planFor: (src: Size) => EncodePlan;
  initialPlan: EncodePlan;
  targetBytes: number | null;
  onEngineDownload: DownloadListener;
}

/**
 * Shared by export and preview: probe every clip, normalize the trims, resolve the frames, split into
 * parts, plan the bitrate. `fastOnly` probes with the fast reader alone, and `signal` stops ffmpeg's
 * reader (see `ProbeOptions`).
 */
async function prepare(
  recipe: EditRecipe,
  deps: ExportDeps | undefined,
  status: (s: ExportStatus) => void,
  checkAbort: () => void,
  { fastOnly = false, signal }: { fastOnly?: boolean; signal?: AbortSignal } = {}
): Promise<Prepared> {
  const onEngineDownload = (loadedBytes: number, totalBytes: number | null) =>
    status({ phase: "loading-engine", engine: "ffmpeg", loadedBytes, totalBytes });
  const d = deps ?? (await loadDefaultDeps());
  const probeOptions: ProbeOptions = {
    onEngineDownload,
    onFallback: (reason) => status({ phase: "probe-fallback", reason }),
    fastOnly,
    signal,
  };
  status({ phase: "probing" });
  const infos: VideoInfo[] = [];
  for (const clip of clipsOf(recipe)) {
    const clipInfo = await d.probe(clip.file, probeOptions);
    status({ phase: "probed", info: clipInfo });
    checkAbort();
    infos.push(clipInfo);
  }
  const [info, ...moreInfos] = infos;

  const out = planOutput(info, recipe, moreInfos);
  const isTimeline = isTimelineRecipe(recipe);
  const timeline: Omit<TimelineJob, "window"> | null = isTimeline
    ? {
        clips: clipsOf(recipe).map((c, i): ComposeClip => ({ file: c.file, info: infos[i], ...out.clipFrames[i] })),
        segments: buildSegments(
          out.clipTrims.map((t, i) => t ?? { start: 0, end: infos[i].durationSec }),
          recipe.speed,
          recipe.reverse,
          recipe.loop
        ),
        totalSec: out.durationSec,
        volume: recipe.volume,
        fadeInSec: recipe.fadeInSec,
        fadeOutSec: recipe.fadeOutSec,
        text: recipe.text,
        watermark: recipe.watermark,
      }
    : null;
  return {
    d,
    info,
    trim: out.trim,
    crop: out.crop,
    fit: out.fit,
    durationSec: out.durationSec,
    parts: out.parts,
    isTimeline,
    timelineFor: (window) => (timeline ? { ...timeline, window } : null),
    base: out.base,
    sourceBps: out.sourceBps,
    planFor: out.planFor,
    initialPlan: out.plan,
    targetBytes: recipe.size.kind === "target" ? recipe.size.bytes : null,
    onEngineDownload,
  };
}

/**
 * A plain recipe's part as a trim of clip 1: the part's output window shifted by the clip's own trim
 * start (on the plain path, output time is clip time from there).
 */
function partTrim(trim: TrimRange | null, clipSec: number, window: TrimRange): TrimRange {
  const start = trim?.start ?? 0;
  return { start: start + window.start, end: Math.min(trim?.end ?? clipSec, start + window.end) };
}

/**
 * The plan the fast engine can run: the full-size one or, when only the size stopped it, the first
 * smaller step it can encode. `check` is the verdict on the plan returned. Shared by export and preview.
 */
async function fastEnginePlan(
  p: Prepared,
  container: Container,
  status: (s: ExportStatus) => void
): Promise<{ plan: EncodePlan; check: SupportCheck }> {
  const engine = p.d.engines.webcodecs;
  // The fast precheck looks at the timeline's clips, which every part shares.
  const timeline = p.timelineFor(p.parts[0]);
  const check = await engine.precheck(p.info, p.initialPlan, container, timeline);
  if (check.ok || !check.smallerMayWork) return { plan: p.initialPlan, check };
  const baseShort = Math.min(p.base.width, p.base.height);
  for (const s of STEP_DOWN_SHORT_SIDES.filter((x) => x < baseShort)) {
    const smaller = { ...p.planFor(scaleToShortSide(p.base, s)), steppedDown: true };
    const c = await engine.precheck(p.info, smaller, container, timeline);
    if (c.ok) {
      status({ phase: "smaller", width: smaller.width, height: smaller.height, reason: check.reason });
      return { plan: smaller, check: c };
    }
  }
  return { plan: p.initialPlan, check };
}

/** The backup engine's own precheck over every part's window: the first refusal, or ok. */
async function backupCheck(p: Prepared, plan: EncodePlan, container: Container): Promise<SupportCheck> {
  for (const window of p.parts) {
    const check = await p.d.engines.ffmpeg.precheck(p.info, plan, container, p.timelineFor(window));
    if (!check.ok) return check;
  }
  return { ok: true };
}

interface BackupPlan {
  plan: EncodePlan;
  /** The verdict on `plan`. */
  check: SupportCheck;
  /** Why the size was lowered, when it was. */
  smallerReason?: string;
}

/**
 * The plan the backup engine can run: `start` or, when only the size stopped it (`smallerMayWork`),
 * the first step of STEP_DOWN_SHORT_SIDES below `start` that passes. Sizes at or above `start`, which
 * may already be a step down, aren't tried again.
 */
async function backupEnginePlan(p: Prepared, start: EncodePlan, container: Container): Promise<BackupPlan> {
  const check = await backupCheck(p, start, container);
  if (check.ok || !check.smallerMayWork) return { plan: start, check };
  const startShort = Math.min(start.width, start.height);
  for (const s of STEP_DOWN_SHORT_SIDES.filter((x) => x < startShort)) {
    const smaller = { ...p.planFor(scaleToShortSide(p.base, s)), steppedDown: true };
    const c = await backupCheck(p, smaller, container);
    if (c.ok) return { plan: smaller, check: c, smallerReason: check.reason };
  }
  return { plan: start, check };
}

export const SAMPLE_SECONDS = 3;

/**
 * A SAMPLE_SECONDS window around the playhead, kept inside the trim (or the whole `durationSec`). A
 * playhead that isn't a finite number counts as the start of that range. Times are clip-relative, or
 * output times when called with a timeline's output length and no trim.
 */
export function sampleWindow(trim: TrimRange | null, durationSec: number, atSec: number): TrimRange {
  const range = trim ?? { start: 0, end: durationSec };
  const at = Number.isFinite(atSec) ? atSec : range.start;
  const length = Math.min(SAMPLE_SECONDS, range.end - range.start);
  const start = Math.min(Math.max(at - length / 2, range.start), range.end - length);
  return { start, end: start + length };
}

export interface SamplePreview {
  blob: Blob;
  /** Clip 1's time for a plain recipe, output time for a timeline (as `atSec`). */
  window: TrimRange;
  /** Estimated size of the full export, over all its parts. */
  estimatedBytes: number;
  plan: EncodePlan;
}

/**
 * A sample must never block or slow an export: they would share the one ffmpeg instance and the
 * device's hardware encoders. So an export stops every sample in flight and waits for it to settle
 * before it starts, and no sample starts while an export is running.
 */
const samplesInFlight = new Set<{ stop(): void; settled: Promise<void> }>();
let exportsRunning = 0;

/**
 * Encode a short sample around `atSec` with the real settings, on the fast engine only. `atSec` is
 * output time for a timeline recipe (`isTimelineRecipe`), and clip 1's time otherwise. Resolves
 * null when it can't run: the fast engine can't read or encode the file, or an export is running
 * (or starts meanwhile). Rejects with `ExportCanceledError` when `options.signal` aborts.
 */
export async function previewSample(
  recipe: EditRecipe,
  atSec: number,
  options: { signal?: AbortSignal } = {},
  deps?: ExportDeps
): Promise<SamplePreview | null> {
  const callerSignal = options.signal;
  if (callerSignal?.aborted) throw new ExportCanceledError();
  if (exportsRunning > 0) return null;

  const controller = new AbortController();
  const onCallerAbort = () => controller.abort();
  callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
  let stoppedByExport = false;
  const work = encodeSample(recipe, atSec, controller.signal, deps);
  const entry = {
    stop: () => {
      stoppedByExport = true;
      controller.abort();
    },
    settled: work.then(
      () => {},
      () => {}
    ),
  };
  samplesInFlight.add(entry);
  try {
    return await work;
  } catch (e) {
    if (e instanceof EngineUnsupportedError) return null;
    if (e instanceof ExportCanceledError && stoppedByExport && !callerSignal?.aborted) return null;
    throw e;
  } finally {
    samplesInFlight.delete(entry);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}

async function encodeSample(
  recipe: EditRecipe,
  atSec: number,
  signal: AbortSignal,
  deps: ExportDeps | undefined
): Promise<SamplePreview | null> {
  const checkAbort = () => {
    if (signal.aborted) throw new ExportCanceledError();
  };
  // Fast reader only: a sample must never download or run ffmpeg.
  const p = await prepare(recipe, deps, () => {}, checkAbort, { fastOnly: true, signal });
  const { plan, check } = await fastEnginePlan(p, recipe.container, () => {});
  if (!check.ok) return null;
  checkAbort();
  // A timeline's playhead is on the output; a plain recipe's is on clip 1 (a split doesn't change that).
  const window = p.isTimeline ? sampleWindow(null, p.durationSec, atSec) : sampleWindow(p.trim, p.info.durationSec, atSec);
  const blob = await p.d.engines.webcodecs.encode({
    file: recipe.file,
    info: p.info,
    plan,
    trim: p.isTimeline ? p.trim : window,
    edits: { rotate: recipe.rotate, flipH: recipe.flipH, flipV: recipe.flipV, crop: p.crop, fit: p.fit },
    container: recipe.container,
    timeline: p.timelineFor(window),
    signal,
    onProgress: () => {},
    onEngineDownload: p.onEngineDownload,
  });
  // The target applies to each part, so a split's estimate is the sum of its parts.
  const estimatedBytes = p.parts.reduce((sum, w) => sum + estimateBytes(plan, w.end - w.start, p.targetBytes), 0);
  return { blob, window, estimatedBytes, plan };
}

export async function exportVideo(
  recipe: EditRecipe,
  options: ExportOptions = {},
  deps?: ExportDeps
): Promise<ExportResult> {
  const started = Date.now();
  exportsRunning++;
  try {
    const samples = Array.from(samplesInFlight);
    for (const s of samples) s.stop();
    await Promise.all(samples.map((s) => s.settled));
    return await runExport(recipe, options, deps, started);
  } finally {
    exportsRunning--;
  }
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Failures no other engine would fix: a cancel, or an edit the user must change (e.g. an unreadable watermark). */
const isFinal = (e: unknown) => e instanceof ExportCanceledError || e instanceof InvalidEditError;

async function runExport(
  recipe: EditRecipe,
  options: ExportOptions,
  deps: ExportDeps | undefined,
  started: number
): Promise<ExportResult> {
  const signal = options.signal ?? new AbortController().signal;
  const status = (s: ExportStatus) => options.onStatus?.(s);
  const checkAbort = () => {
    if (signal.aborted) throw new ExportCanceledError();
  };

  checkAbort();
  const p = await prepare(recipe, deps, status, checkAbort, { signal });
  const { d, info, trim, durationSec, crop, fit, sourceBps, initialPlan, targetBytes, onEngineDownload, parts } = p;

  /** The container written: the recipe's, unless the person took MP4 instead of slow WebM. */
  let container: Container = recipe.container;
  /**
   * Every part on `engine`, in order, each from `startPlan`: one pass, or the target loop for that
   * part's own length. A plain split runs each part as a trim of clip 1; a timeline, as its window.
   */
  const runOn = async (engine: VideoEngine, startPlan: EncodePlan): Promise<PartRun[]> => {
    const runs: PartRun[] = [];
    for (let i = 0; i < parts.length; i++) {
      const window = parts[i];
      checkAbort();
      if (parts.length > 1) status({ phase: "part", index: i + 1, count: parts.length });
      const baseJob: Omit<EncodeJob, "plan"> = {
        file: recipe.file,
        info,
        trim: p.isTimeline || parts.length === 1 ? trim : partTrim(trim, info.durationSec, window),
        edits: { rotate: recipe.rotate, flipH: recipe.flipH, flipV: recipe.flipV, crop, fit },
        container,
        timeline: p.timelineFor(window),
        signal,
        onProgress: (fraction) => options.onProgress?.(fraction),
        onEngineDownload,
      };
      const run =
        targetBytes === null
          ? await singlePass(engine, baseJob, startPlan, status)
          : await targetLoop(engine, baseJob, startPlan, targetBytes, window.end - window.start, sourceBps, status, checkAbort);
      runs.push({ ...run, window });
    }
    return runs;
  };

  const choice = options.engine ?? "auto";
  let engineId: EngineId = "webcodecs";
  let runs: PartRun[];

  const isMobile = d.isMobile ?? isMobileDevice;
  /** Every part on the backup engine, in the recipe's container, once its own precheck has passed. */
  const runOnBackup = async (backup: BackupPlan): Promise<PartRun[]> => {
    if (!backup.check.ok) throw new EngineUnsupportedError(backup.check.reason);
    const { plan } = backup;
    if (backup.smallerReason) status({ phase: "smaller", width: plan.width, height: plan.height, reason: backup.smallerReason });
    container = recipe.container;
    engineId = "ffmpeg";
    return runOn(d.engines.ffmpeg, plan);
  };
  /**
   * Asks before the slow backup engine, at the plan its own precheck passes (`plan` or smaller). With
   * `mp4Instead` the fast engine can run `plan` as MP4, so the question offers that first. `reason` is
   * why the fast engine can't (`cause`: its error, when it threw). With no plan the backup can run,
   * there is nothing to ask: a question whose "continue" can't work is never shown. `NoEngineError`
   * then keeps both reasons (and that MP4 would work).
   */
  const runBackup = async (reason: string, plan: EncodePlan, mp4Instead = false, cause?: unknown): Promise<PartRun[]> => {
    const backup = await backupEnginePlan(p, plan, recipe.container);
    if (!backup.check.ok) throw new NoEngineError(reason, backup.check.reason, mp4Instead, cause);
    const estimatedSec = estimateBackupSeconds(durationSec, backup.plan, isMobile());
    status({ phase: "fallback", reason, estimatedSec });
    const answer = options.confirmFallback
      ? await options.confirmFallback({ reason, estimatedSec, ...(mp4Instead ? { mp4Instead: true as const } : {}) })
      : "continue";
    if (answer === "cancel") throw new ExportCanceledError();
    checkAbort();
    if (answer === "mp4" && mp4Instead) {
      container = "mp4";
      engineId = "webcodecs";
      try {
        return await runOn(d.engines.webcodecs, plan);
      } catch (e) {
        if (isFinal(e)) throw e;
        // MP4 failed on the fast engine as well: offer the backup, which makes what was asked for.
        return runBackup(errorText(e), plan, false, e);
      }
    }
    return runOnBackup(backup);
  };

  if (choice === "ffmpeg") {
    runs = await runOnBackup(await backupEnginePlan(p, initialPlan, recipe.container));
  } else if (choice === "webcodecs") {
    runs = await runOn(d.engines.webcodecs, initialPlan);
  } else {
    const { plan, check } = await fastEnginePlan(p, recipe.container, status);
    if (check.ok) {
      try {
        engineId = "webcodecs";
        runs = await runOn(d.engines.webcodecs, plan);
      } catch (e) {
        if (isFinal(e)) throw e;
        // Deliberate: the backup reuses the plan that was running (possibly stepped down) so the
        // user-told size and estimate match. A split starts over, so every part has one engine and container.
        runs = await runBackup(errorText(e), plan, false, e);
      }
    } else {
      // WebM this device can't make quickly: offer MP4 when the fast engine can make the same plan
      // that way. (When it can't read the file at all, MP4 would be just as slow.)
      const mp4Instead =
        recipe.container === "webm" &&
        (await d.engines.webcodecs.precheck(info, plan, "mp4", p.timelineFor(parts[0]))).ok;
      runs = await runBackup(check.reason, plan, mp4Instead);
    }
  }

  const named: ExportPart[] = runs.map((r, i) => ({
    blob: r.blob,
    fileName: outputFileName(recipe.file.name, container, runs.length > 1 ? i + 1 : undefined),
    startSec: r.window.start,
    endSec: r.window.end,
  }));
  // Every part shares the plan's size; a target loop only changes each part's bitrate.
  const { plan } = runs[0];
  return {
    blob: named[0].blob,
    fileName: named[0].fileName,
    parts: named,
    engine: engineId,
    width: plan.width,
    height: plan.height,
    attempts: runs.reduce((sum, r) => sum + r.attempts, 0),
    steppedDown: plan.steppedDown,
    elapsedMs: Date.now() - started,
    info,
  };
}

async function singlePass(
  engine: VideoEngine,
  baseJob: Omit<EncodeJob, "plan">,
  plan: EncodePlan,
  status: (s: ExportStatus) => void
): Promise<EngineRun> {
  status({ phase: "encoding", engine: engine.id, attempt: 1 });
  return { blob: await engine.encode({ ...baseJob, plan }), plan, attempts: 1 };
}

/** Encode, measure, adjust — until the file lands in [90%, 100%] of the target or passes run out. */
async function targetLoop(
  engine: VideoEngine,
  baseJob: Omit<EncodeJob, "plan">,
  initialPlan: EncodePlan,
  targetBytes: number,
  durationSec: number,
  sourceBps: number | null,
  status: (s: ExportStatus) => void,
  checkAbort: () => void
): Promise<EngineRun> {
  const ceiling = (p: EncodePlan) => videoCeilingBps(p, sourceBps, p.audioBps);
  let plan = initialPlan;
  let best: { blob: Blob; plan: EncodePlan } | null = null;
  let attempts = 0;

  for (let attempt = 1; attempt <= MAX_TARGET_ATTEMPTS; attempt++) {
    checkAbort();
    attempts = attempt;
    status({ phase: "encoding", engine: engine.id, attempt });
    const blob = await engine.encode({ ...baseJob, plan });
    const verdict = judgeAttempt(blob.size, targetBytes);
    if (verdict !== "over" && (!best || blob.size > best.blob.size)) best = { blob, plan };
    if (verdict === "ok") break;
    if (verdict === "under-filled" && plan.videoBps >= ceiling(plan)) break;

    let next = nextVideoBps({
      prevVideoBps: plan.videoBps,
      actualBytes: blob.size,
      targetBytes,
      audioBps: plan.audioBps,
      durationSec,
    });
    if (verdict === "under-filled") next = Math.min(next, ceiling(plan));
    plan = { ...plan, videoBps: next };
  }

  if (!best) throw new TargetNotReachedError();
  return { blob: best.blob, plan: best.plan, attempts };
}
