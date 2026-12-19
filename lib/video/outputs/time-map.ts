/** Output time → clip time: which clip, and which moment of it, the exported video shows at an output time. */
import { buildSegments, sourceFrameAt } from "@/lib/video/compose-plan";
import type { VideoInfo } from "@/lib/video/engines/types";
import { planOutput } from "@/lib/video/plan-output";
import type { EditRecipe } from "@/lib/video/recipe";

export interface ClipTime {
  /** The clip shown, in merge order (0 = clip 1). */
  clip: number;
  /** The clip-relative source time shown (trims use the same clock), in seconds. */
  sec: number;
  /** The output time that frame starts at (for its fade): on the 30 fps grid for a re-timed output, else the time asked for, clamped. */
  outSec: number;
  /** Length of the whole output. */
  totalSec: number;
}

/**
 * The clip and source time the export shows at output time `t`, from the same segments the engines
 * play (`buildSegments`) and the composer's own frame choice (`sourceFrameAt`): a sped-up, slowed or
 * reversed output shows the 30 fps grid frame `t` falls in, even just after an off-grid cut; speed 1
 * shows the source moment itself. `infos` describes every clip, clip 1 first. Before the start is the
 * first frame, at or past the end the last. Size and split settings don't matter; an out-of-range edit
 * throws like an export would.
 */
export function outputToClipTime(recipe: EditRecipe, infos: readonly VideoInfo[], t: number): ClipTime {
  const { clipTrims, durationSec } = planOutput(
    infos[0],
    { ...recipe, size: { kind: "quality", level: "high" }, splitSec: null },
    infos.slice(1)
  );
  const ranges = clipTrims.map((trim, i) => trim ?? { start: 0, end: infos[i].durationSec });
  const { clip, sec, outSec } = sourceFrameAt(buildSegments(ranges, recipe.speed, recipe.reverse, recipe.loop), t);
  return { clip, sec, outSec, totalSec: durationSec };
}
