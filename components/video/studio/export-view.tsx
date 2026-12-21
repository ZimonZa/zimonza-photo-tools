"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Loader2, X } from "lucide-react";
import { Button, FieldGroup, Segmented, UnitField } from "@/components/ui";
import { cn } from "@/lib/utils";
import { MAX_TARGET_MB, MIN_TARGET_MB, mbText, parseMb } from "@/lib/video/target-mb";
import { partWindows } from "@/lib/video/compose-plan";
import { exportProgress, timeLeft } from "@/lib/video/messages";
import { MB, type QualityLevel } from "@/lib/video/recipe";
import { formatTime } from "@/lib/video/timeline";
import { useVideoStore, type OutputFormat } from "@/store/useVideoStore";
import { FormatRow, GifOptions, gifWarning, Mp3Options, SplitControl, useOutputPlan, useSplitChoice } from "./export-options";
import { PartsList, PRIMARY_LINK, SHARE_FAILED, ShareButton, sizeText, ZipButton } from "./export-result";
import { FallbackDialog } from "./fallback-dialog";
import { NoSoundBadge } from "./no-sound-badge";
import { QualitySwitch } from "./quality-switch";
import { useDialogKeys } from "./use-dialog-keys";
import { useExportGuards } from "./use-export-guards";
const SIZE_MODES: { value: "quality" | "target"; label: string }[] = [
  { value: "quality", label: "Best quality" },
  { value: "target", label: "Target" },
];
const LEVELS: { value: QualityLevel; label: string }[] = [
  { value: "high", label: "High" },
  { value: "balanced", label: "Balanced" },
  { value: "small", label: "Small" },
];

const TARGET_MESSAGE = "Enter a size from " + MIN_TARGET_MB + " to " + MAX_TARGET_MB + " MB.";

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};

/** The result's title, by what was made. */
const READY: Record<OutputFormat, string> = { video: "Your video is ready", gif: "Your GIF is ready", mp3: "Your MP3 is ready" };

/**
 * Format, the format's own settings (a video's size and split, a GIF's frame rate and width, an MP3's
 * quality), the planned result and Start export. Edits go straight to the store, so the estimate stays live.
 */
function SettingsStep({ onClose }: { onClose: () => void }) {
  const recipe = useVideoStore((s) => s.recipe);
  const format = useVideoStore((s) => s.output.format);
  const targetMb = useVideoStore((s) => s.targetMb);
  const updateRecipe = useVideoStore((s) => s.updateRecipe);
  const startExport = useVideoStore((s) => s.startExport);
  const plan = useOutputPlan();
  const split = useSplitChoice();
  const [draft, setDraft] = useState(() => mbText(recipe.size.kind === "target" ? recipe.size.bytes / MB : targetMb));
  const mb = parseMb(draft);
  const video = format === "video";
  const isTarget = recipe.size.kind === "target";
  const draftInvalid = video && isTarget && mb === null;
  const blocked = !plan?.ok || draftInvalid || (video && split.invalid) || (format === "mp3" && recipe.muted);
  const partCount = video && plan?.ok ? partWindows(plan.durationSec, recipe.splitSec).length : 1;
  const warning = format === "gif" && plan?.ok ? gifWarning(plan.estimatedBytes) : null;

  const setTarget = (text: string) => {
    setDraft(text);
    const n = parseMb(text);
    if (n !== null) updateRecipe({ size: { kind: "target", bytes: Math.round(n * MB) } });
  };

  return (
    <div className="space-y-5">
      <FormatRow />
      {format === "gif" && <GifOptions />}
      {format === "mp3" && <Mp3Options />}

      {video && (
        <>
          <FieldGroup title="Size">
            <Segmented<"quality" | "target">
              value={recipe.size.kind}
              onChange={(kind) => {
                if (kind === recipe.size.kind) return;
                if (kind === "quality") updateRecipe({ size: { kind: "quality", level: "balanced" } });
                else setTarget(draft);
              }}
              options={SIZE_MODES}
            />
            {recipe.size.kind === "quality" ? (
              <Segmented<QualityLevel>
                value={recipe.size.level}
                onChange={(level) => updateRecipe({ size: { kind: "quality", level } })}
                options={LEVELS}
              />
            ) : (
              <div className="space-y-1.5">
                <UnitField ariaLabel="Target size (MB)" unit="MB" value={draft} invalid={draftInvalid} onChange={setTarget} />
                <p className="text-xs text-muted-foreground">The file will never be bigger than this.</p>
              </div>
            )}
          </FieldGroup>

          <SplitControl split={split} targetSize={isTarget} />
        </>
      )}

      <div className="space-y-2 rounded-xl border border-border bg-card/40 p-3 text-sm">
        {plan?.ok ? (
          <>
            {format !== "mp3" && (
              <p data-testid="export-resolution" className="font-medium tabular-nums">
                {plan.width}×{plan.height}
                {plan.steppedDown && <span className="ml-2 text-xs font-normal text-muted-foreground">lowered to fit</span>}
              </p>
            )}
            <p data-testid="export-estimate" className="tabular-nums text-muted-foreground">
              ≈ {(plan.estimatedBytes / MB).toFixed(1)} MB
              {partCount > 1 && ` · ${partCount} parts`}
              {format === "mp3" && ` · ${formatTime(plan.durationSec)}`}
            </p>
            {warning && <p className="leading-snug text-amber-700 dark:text-amber-500">{warning}</p>}
          </>
        ) : (
          plan && (
            <p role="alert" className="leading-snug text-amber-700 dark:text-amber-500">
              {plan.message}
              {plan.hint && " " + plan.hint}
            </p>
          )
        )}
        {draftInvalid && (
          <p role="alert" className="leading-snug text-amber-700 dark:text-amber-500">
            {TARGET_MESSAGE}
          </p>
        )}
        {video && recipe.muted && <NoSoundBadge />}
      </div>

      <div className="lg:hidden">
        <QualitySwitch />
      </div>

      <div className="flex gap-2">
        <Button variant="outline" onClick={onClose} className="flex-1">
          Close
        </Button>
        <Button variant="primary" disabled={blocked} onClick={() => void startExport()} className="flex-[2]">
          Start export
        </Button>
      </div>
    </div>
  );
}

/**
 * Progress while exporting. The bar shows the current pass and never reaches 100% before the file
 * is ready; a split names the part being made ("Part 2 of 3") and a target size its pass ("Pass 2
 * of up to 4 — adjusting size") as each one starts the bar again. Under the elapsed time, a guess
 * at the time left in this pass once there is enough of it to go on.
 */
function RunningStep({ onClose }: { onClose: () => void }) {
  const state = useVideoStore((s) => s.exportState);
  const muted = useVideoStore((s) => s.recipe.muted && s.output.format === "video");
  // A GIF or MP3 is made at its own quality, so only a video's target size runs passes.
  const targetSize = useVideoStore((s) => s.output.format === "video" && s.recipe.size.kind === "target");
  const cancelExport = useVideoStore((s) => s.cancelExport);
  const answerFallback = useVideoStore((s) => s.answerFallback);
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  if (state.kind !== "running") return null;
  const { percent, pass } = exportProgress(state.progress, state.attempt, targetSize);
  // Each part runs its own passes, so with parts the guess is for this pass too.
  const left = timeLeft(state.progress, tick - state.passStartedAt, targetSize || state.part !== undefined);
  const stage = [state.part && `Part ${state.part.index} of ${state.part.count}`, pass].filter(Boolean).join(" · ");
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm">
        <Loader2 className="h-4 w-4 animate-spin text-accent" />
        <span role="status">{state.statusText}</span>
      </div>
      <div
        role="progressbar"
        aria-label="Export progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={stage ? `${stage}, ${percent}%` : undefined}
        className="h-2.5 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-gradient-to-r from-accent to-accent2 transition-all" style={{ width: percent + "%" }} />
      </div>
      <div className="flex items-start justify-between gap-3 text-xs tabular-nums text-muted-foreground">
        <span>{stage ? `${stage} · ${percent}%` : `${percent}%`}</span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
          <span>Elapsed {clock(tick - state.startedAt)}</span>
          {left && <span>{left}</span>}
        </span>
      </div>
      {muted && <NoSoundBadge />}
      <Button
        onClick={() => {
          cancelExport();
          onClose();
        }}
        className="w-full"
      >
        Cancel
      </Button>
      {state.confirm && (
        <FallbackDialog
          reason={state.confirm.reason}
          estimatedSec={state.confirm.estimatedSec}
          mp4Instead={state.confirm.mp4Instead === true}
          onAnswer={answerFallback}
        />
      )}
    </div>
  );
}

/**
 * The result. One file: the video (the GIF itself, or an audio player for an MP3), its size, Edit
 * again, Share (where the browser can share it) and Download. A split: every part with its own
 * Download and Share, then Download all (ZIP).
 */
function DoneStep({ onClose }: { onClose: () => void }) {
  const state = useVideoStore((s) => s.exportState);
  const muted = useVideoStore((s) => s.recipe.muted);
  const closeResult = useVideoStore((s) => s.closeResult);
  const downloadZip = useVideoStore((s) => s.downloadZip);
  const [shareFailed, setShareFailed] = useState(false);
  if (state.kind !== "done") return null;
  const { files, picture, format } = state;
  const onShareFailed = () => setShareFailed(true);
  const editAgain = (
    <Button
      onClick={() => {
        closeResult();
        onClose();
      }}
      className="flex-1"
    >
      Edit again
    </Button>
  );
  const shareError = shareFailed && (
    <p role="alert" className="text-center text-sm text-amber-700 dark:text-amber-500">
      {SHARE_FAILED}
    </p>
  );
  const details = (
    <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-sm font-medium tabular-nums">
      {files.length > 1 ? `${files.length} parts` : sizeText(files[0].blob.size)}
      {picture && ` · ${picture.width}×${picture.height}`}
      {muted && format === "video" && <NoSoundBadge />}
    </p>
  );

  if (files.length > 1) {
    return (
      <div className="space-y-4">
        {details}
        <PartsList files={files} onShareFailed={onShareFailed} />
        {shareError}
        <ZipButton zipping={state.zipping} error={state.zipError} onClick={() => void downloadZip()} />
        <div className="flex">{editAgain}</div>
      </div>
    );
  }
  const [file] = files;
  return (
    <div className="space-y-4">
      {format === "video" && (
        <video aria-label="Exported video" src={file.url} controls playsInline className="max-h-[50vh] w-full rounded-xl bg-black" />
      )}
      {format === "gif" && (
        // eslint-disable-next-line @next/next/no-img-element -- a local object URL, not an optimisable image
        <img src={file.url} alt="GIF preview" className="mx-auto max-h-[50vh] rounded-xl bg-black object-contain" />
      )}
      {format === "mp3" && <audio aria-label="Exported MP3" src={file.url} controls className="w-full" />}
      {details}
      <div className="flex gap-2">
        {editAgain}
        <ShareButton file={file} onFailed={onShareFailed} />
        <a href={file.url} download={file.fileName} className={cn(PRIMARY_LINK, "flex-[2]")}>
          <Download className="h-4 w-4" />
          Download
        </a>
      </div>
      {shareError}
    </div>
  );
}

function ErrorStep({ onClose }: { onClose: () => void }) {
  const state = useVideoStore((s) => s.exportState);
  const closeResult = useVideoStore((s) => s.closeResult);
  if (state.kind !== "error") return null;
  return (
    <div className="space-y-4">
      <div role="alert" className="space-y-1 text-sm">
        <p className="text-amber-700 dark:text-amber-500">{state.message}</p>
        {state.hint && <p className="text-muted-foreground">{state.hint}</p>}
      </div>
      <Button
        onClick={() => {
          closeResult();
          onClose();
        }}
        className="w-full"
      >
        Back to editor
      </Button>
    </div>
  );
}

/**
 * The export screen: a modal over the editor on computers, the whole screen on phones. Settings,
 * then progress with Cancel, then the result or the error. While it runs the screen stays awake and
 * leaving the page asks first.
 */
export function ExportView({ onClose }: { onClose: () => void }) {
  const load = useVideoStore((s) => s.load);
  const kind = useVideoStore((s) => s.exportState.kind);
  const doneFormat = useVideoStore((s) => (s.exportState.kind === "done" ? s.exportState.format : "video"));
  const closeResult = useVideoStore((s) => s.closeResult);
  const panel = useRef<HTMLDivElement>(null);
  useExportGuards(kind === "running");

  // Escape leaves the view: from settings straight away, from a result or error back to the editor.
  // While exporting it does nothing; stopping takes the Cancel button.
  const leave = useCallback(() => {
    if (kind === "running") return;
    if (kind !== "idle") closeResult();
    onClose();
  }, [kind, closeResult, onClose]);
  const onKeyDown = useDialogKeys(panel, leave);

  // Declared first: it must note where focus was (the Export button) before any effect moves it in.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => before?.focus?.();
  }, []);
  // Each step swaps the buttons under the cursor; keep focus in the dialog.
  useEffect(() => {
    const el = panel.current;
    if (el && (!el.contains(document.activeElement) || document.activeElement === document.body)) el.focus();
  }, [kind]);

  if (load.kind !== "ready") return null;
  const title =
    kind === "running" ? "Exporting…" : kind === "done" ? READY[doneFormat] : kind === "error" ? "Export failed" : "Export";

  return (
    <div className="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm lg:flex lg:items-center lg:justify-center lg:p-6">
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Export"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={cn(
          // Phones: the whole screen, kept clear of a notch and the home indicator.
          "relative flex h-full w-full flex-col overflow-y-auto bg-card pb-[max(1.25rem,env(safe-area-inset-bottom))] pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pt-[max(1.25rem,env(safe-area-inset-top))] outline-none",
          "lg:h-auto lg:max-h-full lg:max-w-md lg:rounded-2xl lg:border lg:border-border-strong lg:p-5 lg:shadow-glow-lg"
        )}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold">{title}</h2>
          {kind === "idle" && (
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted max-lg:-mr-2 max-lg:inline-flex max-lg:min-w-11 max-lg:items-center max-lg:justify-center"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>
        {kind === "idle" && <SettingsStep onClose={onClose} />}
        {kind === "running" && <RunningStep onClose={onClose} />}
        {kind === "done" && <DoneStep onClose={onClose} />}
        {kind === "error" && <ErrorStep onClose={onClose} />}
      </div>
    </div>
  );
}
