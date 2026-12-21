"use client";

import { useEffect, useRef } from "react";
import { useVideoStore } from "@/store/useVideoStore";

/**
 * Opened from the Merge page: until a second clip is added, a line under the clip strip says how,
 * and once the first file is open focus moves to "+ Add clip" (when the strip has one).
 */
export function MergeHint() {
  const show = useVideoStore((s) => s.entry.intent === "merge" && s.recipe.moreClips.length === 0);
  const focused = useRef(false);
  useEffect(() => {
    if (!show || focused.current) return;
    focused.current = true;
    document.querySelector<HTMLElement>('[aria-label="Add clip"]')?.focus({ preventScroll: true });
  }, [show]);
  if (!show) return null;
  return <p className="text-center text-[11px] leading-none text-muted-foreground">Add more clips with + to join them</p>;
}
