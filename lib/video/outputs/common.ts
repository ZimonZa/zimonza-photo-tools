/**
 * Shared plumbing for the outputs made from an edited video (GIF, MP3, a still frame): the export
 * pipeline as injectable deps, file names, progress shares and cancel checks.
 */
import { baseName } from "@/lib/utils";
import type { VideoInfo } from "@/lib/video/engines/types";
import { ExportCanceledError } from "@/lib/video/errors";
import type { ExportOptions, ExportResult, ExportStatus, ProbeOptions } from "@/lib/video/export";
import type { EditRecipe } from "@/lib/video/recipe";

/** The export pipeline an output runs its edits through. Injectable so unit tests can fake it. */
export interface PipelineDeps {
  exportVideo(recipe: EditRecipe, options: ExportOptions): Promise<ExportResult>;
  probe(file: File, options?: ProbeOptions): Promise<VideoInfo>;
}

/** `deps` with the real export pipeline (loaded on demand) filling whatever it leaves out. */
export async function pipeline(deps?: Partial<PipelineDeps>): Promise<PipelineDeps> {
  if (deps?.exportVideo && deps.probe) return { exportVideo: deps.exportVideo, probe: deps.probe };
  const real = await import("@/lib/video/export");
  return {
    exportVideo: deps?.exportVideo ?? ((recipe, options) => real.exportVideo(recipe, options)),
    probe: deps?.probe ?? ((file, options) => real.probeVideo(file, options)),
  };
}

/** Probe options that report the backup reader's download and fallback the way an export does. */
export function probeOptions(onStatus: ((s: ExportStatus) => void) | undefined, signal?: AbortSignal): ProbeOptions {
  return {
    signal,
    onEngineDownload: (loadedBytes, totalBytes) => onStatus?.({ phase: "loading-engine", engine: "ffmpeg", loadedBytes, totalBytes }),
    onFallback: (reason) => onStatus?.({ phase: "probe-fallback", reason }),
  };
}

/** "Trip.MOV" -> "Trip-zimonza", the stem every output file name starts with. */
export function outputStem(inputName: string): string {
  return `${baseName(inputName) || "video"}-zimonza`;
}

/** Rejects with `ExportCanceledError` once `signal` has aborted. */
export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new ExportCanceledError();
}

/** Maps a step's progress (0..1) onto the share `[from, to]` of the whole job. */
export function progressShare(onProgress: ((p: number) => void) | undefined, from: number, to: number): (p: number) => void {
  return (p) => onProgress?.(from + (to - from) * Math.min(1, Math.max(0, p)));
}

/** A signal that never aborts, for steps that need one when the caller gave none. */
export const NEVER_ABORTED: AbortSignal = new AbortController().signal;
