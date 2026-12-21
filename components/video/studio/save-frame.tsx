"use client";

import { useEffect, useRef } from "react";
import { Download, ImageDown, Loader2, Pencil, X } from "lucide-react";
import { Button, Segmented } from "@/components/ui";
import { cn } from "@/lib/utils";
import type { FrameFormat } from "@/lib/video/outputs/frame";
import { formatTime } from "@/lib/video/timeline";
import { planInputsOf, useVideoStore } from "@/store/useVideoStore";
import { PRIMARY_LINK, sizeText } from "./export-result";
import { FallbackDialog } from "./fallback-dialog";
import { useDialogKeys } from "./use-dialog-keys";

const FORMATS: { value: FrameFormat; label: string }[] = [
  { value: "jpeg", label: "JPG" },
  { value: "png", label: "PNG" },
];

/**
 * "Save frame" (lucide `ImageDown`): opens the Save frame dialog on the frame under the playhead.
 * Waits while an export runs or a clip is still being read; a clip being read, or unreadable, is its
 * title then, like the Export button's. `className` places it; `labelClassName` can hide its words visually.
 */
export function SaveFrameButton({ className, labelClassName }: { className?: string; labelClassName?: string }) {
  const openFrame = useVideoStore((s) => s.openFrame);
  const exporting = useVideoStore((s) => s.exportState.kind === "running");
  // Null once every clip is read; else why not ("" before a video is open). A string, so it re-renders only on a change.
  const unread = useVideoStore((s) => {
    const inputs = planInputsOf(s);
    return inputs?.ready ? null : (inputs?.message ?? "");
  });
  return (
    <button
      type="button"
      onClick={openFrame}
      disabled={exporting || unread !== null}
      title={unread || "Save frame"}
      className={cn(
        "inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border px-3 text-sm hover:bg-muted disabled:opacity-50 lg:min-h-9",
        className
      )}
    >
      <ImageDown className="h-4 w-4" aria-hidden />
      <span className={labelClassName}>Save frame</span>
    </button>
  );
}

/**
 * Save frame: the frame under the playhead as a photo, JPG or PNG, with every edit on it. Shows the
 * grab's progress, then the photo with Download and "Edit in photo tools" (which gets the photo as a
 * file and leaves for the photo tools). A modal over the editor on computers, the whole screen on
 * phones; Escape and Close close it.
 */
export function SaveFrameDialog({ onEditInPhotoTools }: { onEditInPhotoTools: (photo: File) => void }) {
  const frame = useVideoStore((s) => s.frame);
  if (!frame) return null;
  return <FrameDialogPanel onEditInPhotoTools={onEditInPhotoTools} />;
}

function FrameDialogPanel({ onEditInPhotoTools }: { onEditInPhotoTools: (photo: File) => void }) {
  const frame = useVideoStore((s) => s.frame);
  const setFrameFormat = useVideoStore((s) => s.setFrameFormat);
  const closeFrame = useVideoStore((s) => s.closeFrame);
  const answerFallback = useVideoStore((s) => s.answerFallback);
  const panel = useRef<HTMLDivElement>(null);
  const onKeyDown = useDialogKeys(panel, closeFrame);

  // Focus goes in on open and back to where it was (the Save frame button) on close.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => before?.focus?.();
  }, []);

  if (!frame) return null;
  const { job } = frame;
  const percent = job.kind === "running" ? Math.min(99, Math.round(job.progress * 100)) : 0;
  const editInPhotoTools = () => {
    if (job.kind !== "done") return;
    const { blob, fileName } = job.file;
    onEditInPhotoTools(new File([blob], fileName, { type: blob.type }));
    closeFrame();
  };

  return (
    <div className="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm lg:flex lg:items-center lg:justify-center lg:p-6">
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Save frame"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={cn(
          // Phones: the whole screen, kept clear of a notch and the home indicator.
          "relative flex h-full w-full flex-col gap-4 overflow-y-auto bg-card pb-[max(1.25rem,env(safe-area-inset-bottom))] pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pt-[max(1.25rem,env(safe-area-inset-top))] outline-none",
          "lg:h-auto lg:max-h-full lg:max-w-md lg:rounded-2xl lg:border lg:border-border-strong lg:p-5 lg:shadow-glow-lg"
        )}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold">Save frame</h2>
            <p className="text-xs tabular-nums text-muted-foreground">Frame at {formatTime(frame.atSec)}</p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={closeFrame}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted max-lg:-mr-2 max-lg:inline-flex max-lg:min-w-11 max-lg:items-center max-lg:justify-center"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <Segmented<FrameFormat> value={frame.format} onChange={setFrameFormat} options={FORMATS} />

        {job.kind === "running" && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden />
              <span role="status">{job.statusText}</span>
            </div>
            <div
              role="progressbar"
              aria-label="Frame progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="h-2.5 overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full rounded-full bg-gradient-to-r from-accent to-accent2 transition-all" style={{ width: percent + "%" }} />
            </div>
          </div>
        )}
        {job.kind === "done" && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL, not an optimisable image */}
            <img src={job.file.url} alt="Frame preview" className="mx-auto max-h-[50vh] rounded-xl bg-black object-contain" />
            <p className="text-center text-sm font-medium tabular-nums">
              {job.width}×{job.height} · {sizeText(job.file.blob.size)}
            </p>
          </>
        )}
        {job.kind === "error" && (
          <div role="alert" className="space-y-1 text-sm">
            <p className="text-amber-700 dark:text-amber-500">{job.message}</p>
            {job.hint && <p className="text-muted-foreground">{job.hint}</p>}
          </div>
        )}

        <div className="flex gap-2 max-lg:mt-auto">
          {job.kind === "error" ? (
            <Button onClick={() => setFrameFormat(frame.format)} className="flex-1">
              Try again
            </Button>
          ) : (
            <Button onClick={editInPhotoTools} disabled={job.kind !== "done"} className="flex-1">
              <Pencil className="h-4 w-4" aria-hidden />
              Edit in photo tools
            </Button>
          )}
          {job.kind === "done" ? (
            <a href={job.file.url} download={job.file.fileName} className={cn(PRIMARY_LINK, "flex-1")}>
              <Download className="h-4 w-4" />
              Download
            </a>
          ) : (
            <Button variant="primary" disabled className="flex-1">
              <Download className="h-4 w-4" aria-hidden />
              Download
            </Button>
          )}
        </div>

        {job.kind === "running" && job.confirm && (
          <FallbackDialog reason={job.confirm.reason} estimatedSec={job.confirm.estimatedSec} onAnswer={answerFallback} />
        )}
      </div>
    </div>
  );
}
