"use client";

import { useId, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { Segmented, Toggle } from "@/components/ui";
import { InvalidEditError, ReverseTooLongError } from "@/lib/video/errors";
import { planOutput } from "@/lib/video/plan-output";
import { EDIT_LIMITS } from "@/lib/video/recipe";
import { useVideoStore, type RecipeEdits } from "@/store/useVideoStore";

/** Fade lengths offered: Off, then the ones within the limits. */
const FADES = [0.5, 1, 2, 3].filter((s) => s >= EDIT_LIMITS.minFadeSec && s <= EDIT_LIMITS.maxFadeSec);
const FADE_OPTIONS = [{ value: "0", label: "Off" }, ...FADES.map((s) => ({ value: String(s), label: `${s} s` }))];

/** A titled group of controls; the title names the group for screen readers. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="space-y-2">
      <p id={id} className="text-xs font-medium text-muted-foreground">
        {title}
      </p>
      {children}
    </div>
  );
}

function StepButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 lg:h-9 lg:w-9"
    >
      {children}
    </button>
  );
}

/**
 * Why the effects can't be exported, in the planner's own words: reverse on a selection longer
 * than the limit, or an edit out of range (fades longer than the video). Null when they can.
 */
function effectsProblem(recipe: RecipeEdits, load: ReturnType<typeof useVideoStore.getState>["load"]): string | null {
  if (load.kind !== "ready") return null;
  const duration = load.info.durationSec;
  const selected = (recipe.trim?.end ?? duration) - (recipe.trim?.start ?? 0);
  if (recipe.reverse && selected > EDIT_LIMITS.reverseMaxSec) return new ReverseTooLongError(EDIT_LIMITS.reverseMaxSec).message;
  try {
    planOutput(load.info, { ...recipe, file: load.file });
    return null;
  } catch (e) {
    return e instanceof InvalidEditError || e instanceof ReverseTooLongError ? e.message : null;
  }
}

/** Reverse, loop (plays) and fades. Each writes its recipe field; the store keeps them within the limits. */
export function EffectsPanel() {
  const load = useVideoStore((s) => s.load);
  const recipe = useVideoStore((s) => s.recipe);
  const updateRecipe = useVideoStore((s) => s.updateRecipe);
  const { reverse, loop, fadeInSec, fadeOutSec } = recipe;
  const problem = effectsProblem(recipe, load);
  // Picking the choice that is already on changes nothing (and keeps the preset).
  const edit = (patch: Partial<RecipeEdits>) => {
    if ((Object.keys(patch) as (keyof RecipeEdits)[]).some((k) => patch[k] !== recipe[k])) updateRecipe(patch);
  };

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <Toggle
          label="Play backwards"
          checked={reverse}
          onChange={(on) => edit({ reverse: on })}
          className="min-h-11 lg:min-h-0"
        />
        <p className="text-xs text-muted-foreground">The sound plays backwards too.</p>
      </div>

      <Group title="Plays">
        <div className="flex items-center gap-3">
          <StepButton label="Fewer plays" disabled={loop <= 1} onClick={() => updateRecipe({ loop: loop - 1 })}>
            <Minus className="h-4 w-4" />
          </StepButton>
          <output aria-live="polite" className="min-w-8 text-center text-base font-semibold tabular-nums">
            {loop}
          </output>
          <StepButton label="More plays" disabled={loop >= EDIT_LIMITS.maxLoop} onClick={() => updateRecipe({ loop: loop + 1 })}>
            <Plus className="h-4 w-4" />
          </StepButton>
          <span className="text-xs text-muted-foreground">1 = once</span>
        </div>
      </Group>

      <Group title="Fade in">
        <Segmented value={String(fadeInSec)} onChange={(v) => edit({ fadeInSec: Number(v) })} options={FADE_OPTIONS} />
      </Group>
      <Group title="Fade out">
        <Segmented value={String(fadeOutSec)} onChange={(v) => edit({ fadeOutSec: Number(v) })} options={FADE_OPTIONS} />
      </Group>

      {problem && (
        <p role="alert" className="text-xs text-amber-700 dark:text-amber-500">
          {problem}
        </p>
      )}
    </div>
  );
}
