/** Output time → clip time: which clip, and which moment of it, the exported video shows at an output time. */
import { buildSegments, needsResample, OUTPUT_FPS, sourceTimeAt } from "@/lib/video/compose-plan";
import type { VideoInfo } from "@/lib/video/engines/types";
import { planOutput } from "@/lib/video/plan-output";
import type { EditRecipe } from "@/lib/video/recipe";

/** Slack for comparing times, as the composer uses. */
const EPS = 1e-6;

export interface ClipTime {
  /** The clip shown, in merge order (0 = clip 1). */
  clip: number;
  /** The clip-relative source time shown (trims use the same clock), in seconds. */
  sec: number;
  /** The output time whose frame this is: the time asked for, clamped, and on the 30 fps grid for re-timed pieces. */
  outSec: number;
  /** Length of the whole output. */
  totalSec: number;
}

/**
 * The clip and source time the export shows at output time `t`, from the same segments the engines
 * play (`buildSegments`). `infos` describes every clip, clip 1 first. `t` is clamped into the output:
 * before the start is the first frame; the last frame is taken one 30 fps step before the end. Sped-up,
 * slowed or reversed pieces show the frame of the 30 fps grid step that `t` falls in, as the composer
 * draws them. Size and split settings don't matter; an out-of-range edit throws like an export would.
 */
export function outputToClipTime(recipe: EditRecipe, infos: readonly VideoInfo[], t: number): ClipTime {
  const { clipTrims, durationSec } = planOutput(
    infos[0],
    { ...recipe, size: { kind: "quality", level: "high" }, splitSec: null },
    infos.slice(1)
  );
  const ranges = clipTrims.map((trim, i) => trim ?? { start: 0, end: infos[i].durationSec });
  const segments = buildSegments(ranges, recipe.speed, recipe.reverse, recipe.loop);
  const lastAt = Math.max(0, durationSec - 1 / OUTPUT_FPS);
  const at = Math.min(Math.max(Number.isFinite(t) ? t : 0, 0), lastAt);
  const seg = segments.find((s) => at < s.outEnd) ?? segments[segments.length - 1];

  let outSec = at;
  if (needsResample(seg)) {
    let k = Math.floor(at * OUTPUT_FPS + EPS);
    // A grid step that starts at the piece's very end belongs to the next piece.
    if (k / OUTPUT_FPS > seg.outEnd - EPS) k--;
    outSec = Math.max(seg.outStart, k / OUTPUT_FPS);
  }
  // Inside the piece; a reversed one starts at its exclusive end, so it is sampled just inside.
  const sec = Math.min(Math.max(sourceTimeAt(seg, outSec), seg.srcStart), seg.srcEnd - EPS);
  return { clip: seg.clip, sec, outSec, totalSec: durationSec };
}
