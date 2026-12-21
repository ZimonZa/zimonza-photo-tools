"use client";

import { useMemo } from "react";
import { Download, FileArchive, Loader2, Share2 } from "lucide-react";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { canShareFile, shareFile } from "@/lib/video/outputs/share";
import { MB } from "@/lib/video/recipe";
import { formatTime } from "@/lib/video/timeline";
import type { OutputFile } from "@/store/useVideoStore";

/** The main Download link: the primary button's look on an `<a download>`. */
export const PRIMARY_LINK =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent to-accent2 px-4 py-2 text-sm font-medium text-accent-foreground shadow-glow transition-all hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** A part's Download link and Share button: outlined, icon-only (44 px wide) on phones. */
const ROW_ACTION =
  "glass inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium transition-all hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-lg:min-w-11";

/** What a share that failed (not one the person closed) says. */
export const SHARE_FAILED = "Couldn't share this file. Use Download instead.";

/** "1.23 MB" (1 MB = 1,000,000 bytes). */
export const sizeText = (bytes: number) => `${(bytes / MB).toFixed(2)} MB`;

/**
 * Share through the device's share sheet, shown only where the browser can share this file. A sheet
 * the person closes does nothing; any other failure calls `onFailed`. `label` names it for a screen
 * reader when the visible word alone isn't enough (a part); `compact` hides the word on phones.
 */
export function ShareButton({
  file,
  label,
  compact = false,
  onFailed,
  className,
}: {
  file: OutputFile;
  label?: string;
  compact?: boolean;
  onFailed: () => void;
  className?: string;
}) {
  const shareable = useMemo(() => canShareFile(file.blob, file.fileName), [file.blob, file.fileName]);
  if (!shareable) return null;
  const share = async () => {
    try {
      await shareFile(file.blob, file.fileName);
    } catch {
      onFailed();
    }
  };
  return (
    <button type="button" aria-label={label} onClick={() => void share()} className={cn(ROW_ACTION, className)}>
      <Share2 className="h-4 w-4" aria-hidden />
      <span className={cn(compact && "max-lg:sr-only")}>Share</span>
    </button>
  );
}

/** Each part of a split: its name, size and length, with Download and (where possible) Share. */
export function PartsList({ files, onShareFailed }: { files: OutputFile[]; onShareFailed: () => void }) {
  return (
    <ul aria-label="Parts" className="divide-y divide-border rounded-xl border border-border">
      {files.map((file, i) => (
        <li key={file.url} className="flex items-center gap-2 px-3 py-2">
          <div className="min-w-0 flex-1">
            <p title={file.fileName} className="truncate text-sm font-medium">
              {file.fileName}
            </p>
            <p className="text-xs tabular-nums text-muted-foreground">
              {sizeText(file.blob.size)}
              {file.durationSec !== null && ` · ${formatTime(file.durationSec)}`}
            </p>
          </div>
          <a href={file.url} download={file.fileName} aria-label={`Download part ${i + 1}`} className={ROW_ACTION}>
            <Download className="h-4 w-4" aria-hidden />
            <span className="max-lg:sr-only">Download</span>
          </a>
          <ShareButton file={file} label={`Share part ${i + 1}`} compact onFailed={onShareFailed} />
        </li>
      ))}
    </ul>
  );
}

/** "Download all (ZIP)": every part in one ZIP; while it is made it says so, and a failure says why. */
export function ZipButton({ zipping, error, onClick }: { zipping: boolean; error: string | null; onClick: () => void }) {
  return (
    <div className="space-y-1.5">
      <Button variant="primary" disabled={zipping} onClick={onClick} className="w-full">
        {zipping ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <FileArchive className="h-4 w-4" aria-hidden />}
        {zipping ? "Making ZIP…" : "Download all (ZIP)"}
      </Button>
      {error && (
        <p role="alert" className="text-center text-sm text-amber-700 dark:text-amber-500">
          {error}
        </p>
      )}
    </div>
  );
}
