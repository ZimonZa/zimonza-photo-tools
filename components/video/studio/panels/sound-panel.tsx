"use client";

import { useRef, type KeyboardEvent } from "react";
import { Volume2, VolumeX, type LucideIcon } from "lucide-react";
import { Slider } from "@/components/ui";
import { EDIT_LIMITS } from "@/lib/video/recipe";
import { cn } from "@/lib/utils";
import { useVideoStore } from "@/store/useVideoStore";
import { useClips } from "../use-clips";

const OPTIONS: { label: "On" | "Off"; muted: boolean; icon: LucideIcon }[] = [
  { label: "On", muted: false, icon: Volume2 },
  { label: "Off", muted: true, icon: VolumeX },
];

/**
 * Sound: On | Off as two large options (a radio group), so a muted export is never a surprise.
 * While On (and a clip has sound), a Volume slider: 100 % = unchanged, above it louder.
 */
export function SoundPanel() {
  const { clips } = useClips();
  const muted = useVideoStore((s) => s.recipe.muted);
  const volume = useVideoStore((s) => s.recipe.volume);
  const updateRecipe = useVideoStore((s) => s.updateRecipe);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  // A merge has sound when any of its clips does, as the planner counts it.
  const hasAudio = clips.length ? clips.some((c) => c.info?.hasAudio ?? c.status !== "error") : true;

  const choose = (next: boolean) => {
    if (next !== muted) updateRecipe({ muted: next });
  };
  // Arrow keys move between the two options, like any radio group.
  const onKeyDown = (e: KeyboardEvent) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const next = !muted;
    choose(next);
    refs.current[next ? 1 : 0]?.focus();
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <span aria-hidden className="text-sm font-medium">
          Sound:
        </span>
        <div role="radiogroup" aria-label="Sound" onKeyDown={onKeyDown} className="grid flex-1 grid-cols-2 gap-2">
          {OPTIONS.map((o, i) => {
            const checked = o.muted === muted;
            const Icon = o.icon;
            return (
              <button
                key={o.label}
                ref={(el) => {
                  refs.current[i] = el;
                }}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                onClick={() => choose(o.muted)}
                className={cn(
                  "flex min-h-14 items-center justify-center gap-2 rounded-xl border text-base font-semibold transition-all duration-200",
                  checked
                    ? o.muted
                      ? "border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-500"
                      : "border-accent/60 bg-accent/10 text-accent shadow-glow"
                    : "border-border text-muted-foreground hover:border-border-strong hover:bg-muted"
                )}
              >
                <Icon className="h-5 w-5" />
                {o.label}
              </button>
            );
          })}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {muted
          ? "The exported video will have no sound."
          : hasAudio
            ? "The exported video keeps its sound."
            : "This video has no sound to keep."}
      </p>
      {!muted && hasAudio && (
        <div className="space-y-2 pt-2">
          <Slider
            label="Volume"
            min={0}
            max={EDIT_LIMITS.maxVolume * 100}
            step={10}
            value={Math.round(volume * 100)}
            display={`${Math.round(volume * 100)}%`}
            onChange={(pct) => pct !== Math.round(volume * 100) && updateRecipe({ volume: pct / 100 })}
          />
          <p className="text-xs text-muted-foreground">Above 100 % is limited so it doesn&apos;t crackle.</p>
        </div>
      )}
    </div>
  );
}
