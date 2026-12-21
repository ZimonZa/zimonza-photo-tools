"use client";

import { useMemo } from "react";
import type { VideoInfo } from "@/lib/video/engines/types";
import { InvalidEditError, ReverseTooLongError, TargetTooSmallError } from "@/lib/video/errors";
import { describeExportError } from "@/lib/video/messages";
import { planOutput } from "@/lib/video/plan-output";
import type { EditRecipe } from "@/lib/video/recipe";
import { planInputsOf, useVideoStore } from "@/store/useVideoStore";

/**
 * What the current settings would export, or why they can't produce a file. `targetTooSmall`: the
 * target MB is the problem, and the export view (which holds that field) is where to fix it.
 */
export type ExportPlanState =
  | { ok: true; width: number; height: number; steppedDown: boolean; estimatedBytes: number; durationSec: number }
  | { ok: false; message: string; hint?: string; targetTooSmall?: true };

/** Turns the editor's recipe into the one an output actually exports (a GIF's or an MP3's). Keep it stable. */
export type PlanAdjust = (recipe: EditRecipe, info: VideoInfo) => EditRecipe;

/**
 * Plan the export for every clip and the current settings; null before clip 1 is ready. A size typed
 * in the Size panel that can't be used counts as a failure, like a planning error, and so does a
 * clip still being read or unreadable. `adjust` plans what a GIF or an MP3 exports instead of the video.
 */
export function useExportPlan(adjust?: PlanAdjust): ExportPlanState | null {
  const load = useVideoStore((s) => s.load);
  const recipe = useVideoStore((s) => s.recipe);
  const clips = useVideoStore((s) => s.clips);
  const sizeDraftError = useVideoStore((s) => s.sizeDraftError);
  return useMemo(() => {
    const inputs = planInputsOf({ load, recipe, clips });
    if (!inputs) return null;
    if (sizeDraftError) return { ok: false, message: sizeDraftError };
    if (!inputs.ready) return { ok: false, message: inputs.message };
    try {
      const planned = adjust ? adjust(inputs.recipe, inputs.info) : inputs.recipe;
      const { plan, estimatedBytes, durationSec } = planOutput(inputs.info, planned, inputs.moreInfos);
      return { ok: true, width: plan.width, height: plan.height, steppedDown: plan.steppedDown, estimatedBytes, durationSec };
    } catch (e) {
      // An edit out of range (reverse too long, fades longer than the video): the planner's own words are for the user.
      if (e instanceof InvalidEditError || e instanceof ReverseTooLongError) return { ok: false, message: e.message };
      const d = describeExportError(e, recipe.size.kind === "target" ? recipe.size.bytes : null);
      return {
        ok: false,
        message: d?.message ?? "Can't plan this export.",
        ...(d?.hint ? { hint: d.hint } : {}),
        ...(e instanceof TargetTooSmallError ? { targetTooSmall: true as const } : {}),
      };
    }
  }, [load, recipe, clips, sizeDraftError, adjust]);
}
