"use client";

import { useMemo, useState } from "react";
import { FieldGroup, Segmented, UnitField } from "@/components/ui";
import { estimateGifBytes, gifFrame, GIF_OPTIONS } from "@/lib/video/outputs/gif";
import { MP3_BITRATES } from "@/lib/video/outputs/mp3";
import { PLATFORM_LIMITS } from "@/lib/video/presets";
import { EDIT_LIMITS, MB, type Container } from "@/lib/video/recipe";
import { useVideoStore, type OutputSettings } from "@/store/useVideoStore";
import { useExportPlan, type ExportPlanState, type PlanAdjust } from "./use-export-plan";

/** The format row's choices: the two video containers, then the GIF and the MP3. */
type FormatChoice = Container | "gif" | "mp3";

const FORMATS: { value: FormatChoice; label: string }[] = [
  { value: "mp4", label: "MP4" },
  { value: "webm", label: "WebM" },
  { value: "gif", label: "GIF" },
  { value: "mp3", label: "MP3" },
];
const GIF_FPS = GIF_OPTIONS.fps.map((f) => ({ value: String(f), label: `${f} fps` }));
const GIF_WIDTHS = GIF_OPTIONS.widths.map((w) => ({ value: String(w), label: `${w} px` }));
const MP3_QUALITY = MP3_BITRATES.map((k) => ({ value: String(k), label: `${k} kbps` }));
export const MUTED_MP3 = "Turn the sound on to make an MP3.";

type SplitMode = "off" | "status" | "custom";

const STATUS_SEC = PLATFORM_LIMITS.whatsappStatusSeconds;
/** Where a Custom part length starts when the recipe has none of its own. */
const DEFAULT_CUSTOM_SEC = 30;
const SPLIT_MODES: { value: SplitMode; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "status", label: `WhatsApp Status (${STATUS_SEC} s)` },
  { value: "custom", label: "Custom" },
];
const SPLIT_MESSAGE = `Parts must be at least ${EDIT_LIMITS.minSplitSec} seconds long.`;

/** A typed part length in seconds (comma or dot), or null unless it is a number of at least `minSplitSec`. */
export function parseSplitSec(text: string): number | null {
  const t = text.trim().replace(",", ".");
  const n = Number(t);
  return t !== "" && Number.isFinite(n) && n >= EDIT_LIMITS.minSplitSec ? n : null;
}

/**
 * The split choice: Off, WhatsApp Status or Custom seconds, starting from the recipe's split. Valid
 * choices go straight to the recipe; a Custom length under the minimum stays a draft (`invalid`) and
 * the recipe keeps its last good one.
 */
export function useSplitChoice() {
  const splitSec = useVideoStore((s) => s.recipe.splitSec);
  const updateRecipe = useVideoStore((s) => s.updateRecipe);
  const [mode, setMode] = useState<SplitMode>(() => (splitSec === null ? "off" : splitSec === STATUS_SEC ? "status" : "custom"));
  const [draft, setDraft] = useState(() => String(splitSec !== null && splitSec !== STATUS_SEC ? splitSec : DEFAULT_CUSTOM_SEC));

  const type = (text: string) => {
    setDraft(text);
    const sec = parseSplitSec(text);
    if (sec !== null) updateRecipe({ splitSec: sec });
  };
  const choose = (next: SplitMode) => {
    if (next === mode) return;
    setMode(next);
    if (next === "off") updateRecipe({ splitSec: null });
    else if (next === "status") updateRecipe({ splitSec: STATUS_SEC });
    else type(draft);
  };
  return { mode, draft, invalid: mode === "custom" && parseSplitSec(draft) === null, choose, type };
}

export type SplitChoice = ReturnType<typeof useSplitChoice>;

/** "Split into parts": the choice, Custom's seconds, and with a target size what it means for each part. */
export function SplitControl({ split, targetSize }: { split: SplitChoice; targetSize: boolean }) {
  return (
    <FieldGroup title="Split into parts">
      <Segmented<SplitMode> value={split.mode} onChange={split.choose} options={SPLIT_MODES} />
      {split.mode === "custom" && (
        <UnitField ariaLabel="Part length in seconds" unit="s" value={split.draft} invalid={split.invalid} onChange={split.type} />
      )}
      {split.invalid && (
        <p role="alert" className="text-xs leading-snug text-amber-700 dark:text-amber-500">
          {SPLIT_MESSAGE}
        </p>
      )}
      {split.mode !== "off" && targetSize && <p className="text-xs text-muted-foreground">Each part is at or under the target.</p>}
    </FieldGroup>
  );
}

/** Format: MP4 | WebM | GIF | MP3. A video format sets the recipe's container; GIF and MP3 the output. */
export function FormatRow() {
  const format = useVideoStore((s) => s.output.format);
  const container = useVideoStore((s) => s.recipe.container);
  const setOutput = useVideoStore((s) => s.setOutput);
  const updateRecipe = useVideoStore((s) => s.updateRecipe);
  const choose = (next: FormatChoice) => {
    if (next === "gif" || next === "mp3") return setOutput({ format: next });
    setOutput({ format: "video" });
    if (next !== container) updateRecipe({ container: next });
  };
  return (
    <FieldGroup title="Format">
      <Segmented<FormatChoice> value={format === "video" ? container : format} onChange={choose} options={FORMATS} />
    </FieldGroup>
  );
}

/** A GIF's Frame rate and Width. */
export function GifOptions() {
  const output = useVideoStore((s) => s.output);
  const setOutput = useVideoStore((s) => s.setOutput);
  return (
    <>
      <FieldGroup title="Frame rate">
        <Segmented value={String(output.gifFps)} onChange={(v) => setOutput({ gifFps: Number(v) })} options={GIF_FPS} />
      </FieldGroup>
      <FieldGroup title="Width">
        <Segmented value={String(output.gifWidth)} onChange={(v) => setOutput({ gifWidth: Number(v) })} options={GIF_WIDTHS} />
      </FieldGroup>
    </>
  );
}

/** An MP3's Quality; with the sound off there is nothing to make, so it says why and stays disabled. */
export function Mp3Options() {
  const kbps = useVideoStore((s) => s.output.mp3Kbps);
  const muted = useVideoStore((s) => s.recipe.muted);
  const setOutput = useVideoStore((s) => s.setOutput);
  return (
    <FieldGroup title="Quality">
      <fieldset disabled={muted} className={muted ? "opacity-60" : undefined}>
        <Segmented value={String(kbps)} onChange={(v) => setOutput({ mp3Kbps: Number(v) })} options={MP3_QUALITY} />
      </fieldset>
      {muted && (
        <p role="alert" className="text-xs leading-snug text-amber-700 dark:text-amber-500">
          {MUTED_MP3}
        </p>
      )}
    </FieldGroup>
  );
}

/** What a GIF or an MP3 actually exports (see `exportGif`, `exportMp3`): one file at its own quality, no split. */
function adjustFor({ format, gifWidth }: Pick<OutputSettings, "format" | "gifWidth">): PlanAdjust | undefined {
  if (format === "video") return undefined;
  const whole = { splitSec: null, size: { kind: "quality", level: "high" }, container: "mp4" } as const;
  if (format === "mp3") return (recipe) => ({ ...recipe, ...whole });
  return (recipe, info) => ({ ...recipe, ...whole, muted: true, frame: gifFrame(recipe, info, gifWidth) });
}

/**
 * The export plan for the chosen format: the video's, or for a GIF its picture size and
 * `estimateGifBytes`, for an MP3 its length at the chosen bitrate.
 */
export function useOutputPlan(): ExportPlanState | null {
  const { format, gifWidth, gifFps, mp3Kbps } = useVideoStore((s) => s.output);
  const adjust = useMemo(() => adjustFor({ format, gifWidth }), [format, gifWidth]);
  const plan = useExportPlan(adjust);
  if (!plan?.ok || format === "video") return plan;
  const estimatedBytes =
    format === "gif"
      ? estimateGifBytes({ width: plan.width, height: plan.height, fps: gifFps, durationSec: plan.durationSec })
      : Math.round((mp3Kbps * 1000 * plan.durationSec) / 8);
  return { ...plan, estimatedBytes };
}

/** Above `GIF_OPTIONS.warnBytes`: how big the GIF will be and what makes it smaller. */
export function gifWarning(bytes: number): string | null {
  if (bytes <= GIF_OPTIONS.warnBytes) return null;
  return `This GIF will be large (about ${Math.round(bytes / MB)} MB). Try a shorter trim or a smaller width.`;
}
