import { planQuality, planTarget, type EncodePlan } from "@/lib/video/bitrate";
import { partWindows } from "@/lib/video/compose-plan";
import type { VideoInfo } from "@/lib/video/engines/types";
import { InvalidEditError, ReverseTooLongError } from "@/lib/video/errors";
import { resolveFrame, SAME_SHAPE_TOLERANCE, type CropRect, type FitMode } from "@/lib/video/frame";
import type { Size } from "@/lib/video/geometry";
import { clipsOf, EDIT_LIMITS, normalizeTrim, type EditRecipe, type TrimRange } from "@/lib/video/recipe";

export interface OutputPlan {
  plan: EncodePlan;
  /** Clip 1's crop and fit (same as `clipFrames[0]`). */
  crop: CropRect | null;
  fit: FitMode | null;
  /** Length of the whole output: all clips, divided by speed, times loop. */
  durationSec: number;
  /** Clip 1's trim. */
  trim: TrimRange | null;
  /** Each clip's normalized trim, in merge order. */
  clipTrims: (TrimRange | null)[];
  /** Each clip's crop and fit; clip 1 equals `crop`/`fit`. */
  clipFrames: { crop: CropRect | null; fit: FitMode | null }[];
  /** Output-time windows, one per part; a single window covers everything without a split. */
  parts: TrimRange[];
  /** Length of the longest part. */
  partSec: number;
  /** Estimated size of the longest part; never above the target in target mode. */
  estimatedPartBytes: number;
  /** Estimated total size over all parts; each part is never above the target in target mode. */
  estimatedBytes: number;
  /** Size before any fit, and the whole-file source bitrate: the engine step-down and target loop need them. */
  base: Size;
  sourceBps: number | null;
  /** The plan for another source size (the step-down sizes), sized for the longest part. */
  planFor: (src: Size) => EncodePlan;
}

/** Estimated output bytes for a plan: bitrate times length, capped at the target when there is one. */
export function estimateBytes(plan: EncodePlan, durationSec: number, targetBytes: number | null): number {
  const bytes = Math.round(((plan.videoBps + plan.audioBps) * durationSec) / 8);
  return targetBytes === null ? bytes : Math.min(bytes, targetBytes);
}

/** Throws `InvalidEditError` for an out-of-range timeline edit; `durationSec` is the output length. */
function checkEdits(recipe: EditRecipe, durationSec: number): void {
  const L = EDIT_LIMITS;
  if (recipe.moreClips.length + 1 > L.maxClips) throw new InvalidEditError(`You can join up to ${L.maxClips} clips.`);
  if (!(recipe.speed >= L.minSpeed && recipe.speed <= L.maxSpeed))
    throw new InvalidEditError("Speed must be between 0.25× and 4×.");
  if (!Number.isInteger(recipe.loop) || recipe.loop < 1 || recipe.loop > L.maxLoop)
    throw new InvalidEditError(`Loop must be a whole number from 1 to ${L.maxLoop}.`);
  if (!(recipe.volume >= 0 && recipe.volume <= L.maxVolume))
    throw new InvalidEditError("Volume must be between 0 % and 300 %.");
  for (const fade of [recipe.fadeInSec, recipe.fadeOutSec]) {
    if (fade !== 0 && !(fade >= L.minFadeSec && fade <= L.maxFadeSec))
      throw new InvalidEditError("Fades must be 0.5 to 3 seconds.");
  }
  if (recipe.fadeInSec + recipe.fadeOutSec > durationSec) throw new InvalidEditError("The fades are longer than the video.");
  if (recipe.splitSec !== null && !(recipe.splitSec >= L.minSplitSec))
    throw new InvalidEditError(`Parts must be at least ${L.minSplitSec} seconds long.`);
  if (recipe.text && recipe.text.text.length > L.maxTextLength)
    throw new InvalidEditError(`Text can be up to ${L.maxTextLength} characters.`);
}

/**
 * Plan an export without encoding: normalize each clip's trim, check the edits, resolve the frames,
 * split into parts, and pick the bitrate for the longest part. `moreInfos` describes `recipe.moreClips`, in order.
 * Throws `InvalidTrimError`, `InvalidEditError`, `ReverseTooLongError`, `InvalidSizeError` or `TargetTooSmallError`
 * like an export would.
 */
export function planOutput(info: VideoInfo, recipe: EditRecipe, moreInfos: readonly VideoInfo[] = []): OutputPlan {
  if (recipe.moreClips.length + 1 > EDIT_LIMITS.maxClips)
    throw new InvalidEditError(`You can join up to ${EDIT_LIMITS.maxClips} clips.`);
  if (moreInfos.length !== recipe.moreClips.length) throw new Error("Missing clip details.");
  const clips = clipsOf(recipe);
  const infos = [info, ...moreInfos];
  const clipTrims = clips.map((c, i) => normalizeTrim(c.trim, infos[i].durationSec));
  const clipSecs = clipTrims.map((t, i) => (t ? t.end - t.start : infos[i].durationSec));
  const sourceSec = clipSecs.reduce((a, b) => a + b, 0);
  const durationSec = (sourceSec / recipe.speed) * recipe.loop;
  checkEdits(recipe, durationSec);
  if (recipe.reverse && sourceSec > EDIT_LIMITS.reverseMaxSec) throw new ReverseTooLongError(EDIT_LIMITS.reverseMaxSec);

  const first = resolveFrame({ width: info.width, height: info.height }, recipe.rotate, recipe.crop, recipe.frame);
  const { base } = first;
  const clipFrames = [{ crop: first.crop, fit: first.fit }];
  for (let i = 1; i < clips.length; i++) {
    const own = resolveFrame(
      { width: infos[i].width, height: infos[i].height },
      recipe.rotate,
      clips[i].crop,
      { kind: "source", maxLongSide: null }
    );
    const sameShape =
      Math.abs(base.width / base.height / (own.base.width / own.base.height) - 1) <= SAME_SHAPE_TOLERANCE;
    const fit = sameShape ? null : recipe.frame.kind === "exact" ? recipe.frame.fit : "blur";
    clipFrames.push({ crop: own.crop, fit });
  }

  const parts = partWindows(durationSec, recipe.splitSec);
  const partSec = Math.max(...parts.map((p) => p.end - p.start));
  // Whole-file average bitrate: re-encoding never needs more than the source already spent.
  // A sped-up output shows more source per second, so it may use more bits.
  const totalSrcSec = infos.reduce((a, i) => a + i.durationSec, 0);
  const totalBytes = clips.reduce((a, c) => a + c.file.size, 0);
  const sourceBps = totalSrcSec > 0 ? ((totalBytes * 8) / totalSrcSec) * Math.max(1, recipe.speed) : null;
  const hasAudio = infos.some((i) => i.hasAudio);
  const planFor = (src: Size): EncodePlan =>
    recipe.size.kind === "target"
      ? planTarget({
          source: src,
          durationSec: partSec,
          targetBytes: recipe.size.bytes,
          hasAudio,
          muted: recipe.muted,
          maxLongSide: null,
          sourceBps,
        })
      : planQuality({
          source: src,
          level: recipe.size.level,
          hasAudio,
          muted: recipe.muted,
          maxLongSide: null,
          sourceBps,
        });
  const plan = planFor(base);
  const targetBytes = recipe.size.kind === "target" ? recipe.size.bytes : null;
  return {
    plan,
    crop: first.crop,
    fit: first.fit,
    durationSec,
    trim: clipTrims[0],
    clipTrims,
    clipFrames,
    parts,
    partSec,
    estimatedPartBytes: estimateBytes(plan, partSec, targetBytes),
    estimatedBytes: parts.reduce((sum, p) => sum + estimateBytes(plan, p.end - p.start, targetBytes), 0),
    base,
    sourceBps,
    planFor,
  };
}
