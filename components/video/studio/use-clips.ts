"use client";

import { useMemo } from "react";
import { orderedClips, useVideoStore, type OrderedClip } from "@/store/useVideoStore";

/**
 * Every clip in play order (clip 1 first, each with its own trim and crop), the active clip's index
 * and the active clip itself (null until clip 1 is ready).
 */
export function useClips(): { clips: OrderedClip[]; active: number; activeClip: OrderedClip | null } {
  const load = useVideoStore((s) => s.load);
  const recipe = useVideoStore((s) => s.recipe);
  const more = useVideoStore((s) => s.clips);
  const firstClipId = useVideoStore((s) => s.firstClipId);
  const active = useVideoStore((s) => s.activeClip);
  const clips = useMemo(() => orderedClips({ load, recipe, clips: more, firstClipId }), [load, recipe, more, firstClipId]);
  return { clips, active, activeClip: clips[active] ?? null };
}
