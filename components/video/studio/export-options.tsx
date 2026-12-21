"use client";

import { useState } from "react";
import { FieldGroup, Segmented, UnitField } from "@/components/ui";
import { PLATFORM_LIMITS } from "@/lib/video/presets";
import { EDIT_LIMITS } from "@/lib/video/recipe";
import { useVideoStore } from "@/store/useVideoStore";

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
