"use client";

import { Segmented, Slider } from "@/components/ui";
import { EDIT_LIMITS } from "@/lib/video/recipe";
import { useVideoStore } from "@/store/useVideoStore";

/** The quick choices, within the limits. */
const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4].filter((s) => s >= EDIT_LIMITS.minSpeed && s <= EDIT_LIMITS.maxSpeed);

/** "1.5×", "0.25×", "2×": at most two decimals, no trailing zeros. */
export const speedLabel = (speed: number) => `${Number(speed.toFixed(2))}×`;

const OPTIONS = SPEEDS.map((s) => ({ value: String(s), label: speedLabel(s) }));

/** Speed: quick choices and a fine slider. Writes `recipe.speed`; the store keeps it within the limits. */
export function SpeedPanel() {
  const speed = useVideoStore((s) => s.recipe.speed);
  const updateRecipe = useVideoStore((s) => s.updateRecipe);
  const choose = (next: number) => {
    // The slider's steps can carry float noise (1.1500000000000001).
    const rounded = Math.round(next * 100) / 100;
    if (rounded !== speed) updateRecipe({ speed: rounded });
  };

  return (
    <div className="space-y-5">
      {/* A speed between the choices (from the slider) leaves none of them pressed. */}
      <Segmented value={String(speed)} onChange={(v) => choose(Number(v))} options={OPTIONS} />
      <Slider
        label="Speed"
        min={EDIT_LIMITS.minSpeed}
        max={EDIT_LIMITS.maxSpeed}
        step={0.05}
        value={speed}
        display={speedLabel(speed)}
        onChange={choose}
      />
      <p className="text-xs text-muted-foreground">Voices keep their normal pitch.</p>
    </div>
  );
}
