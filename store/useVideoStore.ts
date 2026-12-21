import { saveAs } from "file-saver";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import type { VideoInfo } from "@/lib/video/engines/types";
import { isMobileDevice } from "@/lib/video/estimate";
import { remapCrop } from "@/lib/video/frame";
import { describeExportError, describeStudioStatus } from "@/lib/video/messages";
import { applyPreset, VIDEO_PRESETS, type PresetId } from "@/lib/video/presets";
import { BASE_RECIPE, EDIT_LIMITS, isTimelineRecipe, MB, type Container, type EditRecipe } from "@/lib/video/recipe";
import { outputStem } from "@/lib/video/outputs/common";
import { clipToOutputTime } from "@/lib/video/timeline";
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

/** A finished file and the object URL its preview, Download and Share use. */
export interface OutputFile {
  blob: Blob;
  fileName: string;
  url: string;
  /** Its length in seconds (a video part); null when not known. */
  durationSec: number | null;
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
  /** Every file made, in order: the parts of a split, else the one file. */
  files: OutputFile[];
  /** The picture's size. */
  picture: { width: number; height: number };
  /** "Download all (ZIP)" is being made, and why the last one failed. */
  zipping: boolean;
  zipError: string | null;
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

  openFile(file: File): Promise<void>;
  reset(): void;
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
   * The export view covers the preview (true) or uncovers it (false). While covered no quality
   * sample is made; one in progress stops, and uncovering schedules a fresh one.
   */
  setPreviewSuspended(on: boolean): void;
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

/** Build the editor store. Tests pass fake deps. */
export function createVideoStore(deps: VideoStoreDeps): UseBoundStore<StoreApi<VideoState>> {
  let sampleTimer: ReturnType<typeof setTimeout> | null = null;
  let sampleAbort: AbortController | null = null;
  let sampleRun = 0;
  let loadRun = 0;
  let probeAbort: AbortController | null = null;
  let proxyAbort: AbortController | null = null;
  let exportAbort: AbortController | null = null;
  let exportRun = 0;
  let fallbackResolve: ((answer: FallbackAnswer) => void) | null = null;
  let seekId = 0;
  let previewSuspended = false;

  const initialQuality = (enabled: boolean, mode: QualityState["mode"] = "original"): QualityState => ({
    enabled,
    mode,
    status: "idle",
    url: null,
    estimatedBytes: null,
  });

  return create<VideoState>((set, get) => {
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

    const fullRecipe = (): EditRecipe | null => {
      const { load, recipe } = get();
      return load.kind === "ready" ? { ...recipe, file: load.file } : null;
    };

    /**
     * Where the sample starts: a timeline recipe's sample is placed in output time (where the
     * playhead's frame plays in the result), a plain recipe's in clip time.
     */
    const sampleTime = (recipe: EditRecipe): number => {
      const { load, playhead } = get();
      if (load.kind !== "ready" || !isTimelineRecipe(recipe)) return playhead;
      return clipToOutputTime(recipe, load.info.durationSec, playhead);
    };

    const runSample = async () => {
      const recipe = fullRecipe();
      if (!recipe || !get().quality.enabled || get().exportState.kind === "running" || previewSuspended) return;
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
      const { quality, load, exportState } = get();
      if (load.kind !== "ready" || exportState.kind === "running" || previewSuspended) return;
      if (!quality.enabled) {
        if (quality.status === "working") set({ quality: { ...quality, status: "idle" } });
        return;
      }
      sampleTimer = setTimeout(() => {
        sampleTimer = null;
        void runSample();
      }, QUALITY_DEBOUNCE_MS);
    };

    /** Revoke the URLs of a finished export's files. */
    const revokeResult = (state: ExportState) => {
      if (state.kind === "done") for (const f of state.files) deps.revoke(f.url);
    };

    const releaseClip = () => {
      loadRun++;
      // Cancel a running export: answer an open question "no", abort, and make its late results stale.
      exportRun++;
      fallbackResolve?.("cancel");
      fallbackResolve = null;
      exportAbort?.abort();
      exportAbort = null;
      probeAbort?.abort();
      probeAbort = null;
      proxyAbort?.abort();
      proxyAbort = null;
      stopSample();
      const { load, quality, exportState } = get();
      if (load.kind === "ready" && load.previewUrl) deps.revoke(load.previewUrl);
      if (quality.url) deps.revoke(quality.url);
      revokeResult(exportState);
    };

    /** A finished video export: every part with its own object URL. */
    const finishedVideo = (result: ExportResult): ExportState => ({
      kind: "done",
      files: result.parts.map((p) => ({ blob: p.blob, fileName: p.fileName, url: deps.objectUrl(p.blob), durationSec: p.endSec - p.startSec })),
      picture: { width: result.width, height: result.height },
      zipping: false,
      zipError: null,
    });

    const clipDefaults = (): Pick<
      VideoState,
      "recipe" | "presetId" | "targetMb" | "tool" | "playhead" | "currentTime" | "exportState" | "sizeDraftError"
    > => ({
      recipe: { ...BASE_RECIPE },
      presetId: "custom",
      targetMb: DEFAULT_TARGET_MB,
      tool: "trim",
      playhead: 0,
      currentTime: 0,
      exportState: { kind: "idle" },
      sizeDraftError: null,
    });

    return {
      load: { kind: "empty" },
      ...clipDefaults(),
      seekRequest: { time: 0, id: 0 },
      quality: initialQuality(!deps.isMobile()),
      entry: { intent: null, container: null },

      async openFile(file) {
        releaseClip();
        const run = loadRun;
        const defaults = clipDefaults();
        const { container } = get().entry;
        set({
          ...defaults,
          ...(container ? { recipe: { ...defaults.recipe, container } } : {}),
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
      },

      reset() {
        releaseClip();
        set({ ...clipDefaults(), load: { kind: "empty" }, quality: initialQuality(get().quality.enabled, get().quality.mode) });
      },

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
        set({ recipe: applied, presetId: id });
        scheduleSample();
      },

      setTargetMb(mb) {
        set({ targetMb: mb });
        if (get().presetId === "form") get().choosePreset("form");
      },

      setSizeDraftError: (sizeDraftError) => set({ sizeDraftError }),

      setTool: (tool) => set({ tool }),

      setEntry: (entry) => set({ entry }),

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
        if (!recipe || get().exportState.kind === "running") return;
        stopSample();
        revokeResult(get().exportState);
        const startedAt = deps.now();
        set((s) => ({
          quality: { ...s.quality, status: s.quality.status === "working" ? "idle" : s.quality.status },
          exportState: {
            kind: "running",
            statusText: "Starting…",
            progress: 0,
            attempt: 0,
            startedAt,
            passStartedAt: startedAt,
            confirm: null,
          },
        }));
        const run = ++exportRun;
        const controller = new AbortController();
        exportAbort = controller;
        const patchRunning = (patch: Partial<Extract<ExportState, { kind: "running" }>>) =>
          set((s) => (s.exportState.kind === "running" ? { exportState: { ...s.exportState, ...patch } } : s));
        const targetBytes = recipe.size.kind === "target" ? recipe.size.bytes : null;
        // A pass can wait for the backup engine's download; its first progress after that puts the
        // pass's own line back and starts its clock.
        let passText: string | null = null;
        let downloading = false;

        try {
          const result = await deps.exportVideo(recipe, {
            signal: controller.signal,
            onProgress: (progress) => {
              if (run !== exportRun) return;
              if (!downloading) return patchRunning({ progress });
              downloading = false;
              patchRunning({ progress, passStartedAt: deps.now(), ...(passText ? { statusText: passText } : {}) });
            },
            onStatus: (status) => {
              if (run !== exportRun) return;
              const statusText = describeStudioStatus(status);
              downloading = status.phase === "loading-engine";
              if (status.phase === "part") return patchRunning({ statusText, part: { index: status.index, count: status.count } });
              if (status.phase !== "encoding") return patchRunning({ statusText });
              passText = statusText;
              patchRunning({ statusText, attempt: status.attempt, progress: 0, passStartedAt: deps.now() });
            },
            confirmFallback: (confirm) =>
              new Promise<FallbackAnswer>((resolve) => {
                if (run !== exportRun) return resolve("cancel");
                fallbackResolve?.("cancel");
                fallbackResolve = resolve;
                patchRunning({ confirm });
              }),
          });
          if (run !== exportRun) return; // superseded by a new clip or export
          if (controller.signal.aborted) set({ exportState: { kind: "idle" } });
          else set({ exportState: finishedVideo(result) });
        } catch (e) {
          if (run !== exportRun) return;
          const described = describeExportError(e, targetBytes);
          set({
            exportState: described
              ? { kind: "error", message: described.message, ...(described.hint ? { hint: described.hint } : {}) }
              : { kind: "idle" },
          });
        } finally {
          if (run === exportRun) {
            fallbackResolve?.("cancel");
            fallbackResolve = null;
            exportAbort = null;
          }
        }
        scheduleSample();
      },

      cancelExport() {
        get().answerFallback("cancel");
        exportAbort?.abort();
      },

      answerFallback(answer) {
        const resolve = fallbackResolve;
        if (!resolve) return;
        fallbackResolve = null;
        set((s) => ({
          ...(answer === "mp4" ? { recipe: { ...s.recipe, container: "mp4" as const } } : {}),
          ...(s.exportState.kind === "running" ? { exportState: { ...s.exportState, confirm: null } } : {}),
        }));
        resolve(answer);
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
