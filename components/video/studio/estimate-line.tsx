"use client";

import { MB, type Container } from "@/lib/video/recipe";
import { formatTime } from "@/lib/video/timeline";
import { cn } from "@/lib/utils";
import { useVideoStore } from "@/store/useVideoStore";
import { NoSoundBadge } from "./no-sound-badge";
import { MUTED_MP3, useOutputPlan } from "./export-options";

const FORMAT: Record<Container | "gif" | "mp3", string> = { mp4: "MP4", webm: "WebM", gif: "GIF", mp3: "MP3" };

/**
 * "≈ X MB · W×H · MP4 · 0:04.0" (the length after speed and loop) for the chosen format (an MP3 has
 * no picture), or in amber why the settings can't produce a file (a size typed in the Size panel
 * that can't be used, a planning error with its hint, an MP3 with the sound off), plus a No sound
 * badge for a video.
 */
export function EstimateLine({ className }: { className?: string }) {
  const recipe = useVideoStore((s) => s.recipe);
  const format = useVideoStore((s) => s.output.format);
  const plan = useOutputPlan();
  if (!plan) return null;
  const label = FORMAT[format === "video" ? recipe.container : format];
  const text = !plan.ok
    ? { ok: false as const, line: plan.hint ? `${plan.message} ${plan.hint}` : plan.message }
    : format === "mp3" && recipe.muted
      ? { ok: false as const, line: MUTED_MP3 }
      : {
          ok: true as const,
          line: [
            `≈ ${(plan.estimatedBytes / MB).toFixed(1)} MB`,
            ...(format === "mp3" ? [] : [`${plan.width}×${plan.height}`]),
            label,
            formatTime(plan.durationSec),
          ].join(" · "),
        };
  return (
    // Polite live region: a screen reader hears it when the settings stop (or start) producing a file.
    <div
      data-testid="estimate"
      aria-live="polite"
      aria-atomic="true"
      className={cn("flex min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-sm", className)}
    >
      <span className={cn("leading-snug", text.ok ? "font-medium tabular-nums" : "text-amber-700 dark:text-amber-500")}>{text.line}</span>
      {recipe.muted && format === "video" && <NoSoundBadge />}
    </div>
  );
}
