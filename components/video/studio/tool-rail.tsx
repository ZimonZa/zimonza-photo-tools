"use client";

import { Crop, Gauge, Maximize2, RotateCw, Scissors, Sparkles, Type, Volume2, VolumeX } from "lucide-react";
import type { ReactNode } from "react";
import type { ToolId } from "@/store/useVideoStore";
import { cn } from "@/lib/utils";

export const TOOLS: { id: ToolId; label: string }[] = [
  { id: "trim", label: "Trim" },
  { id: "crop", label: "Crop" },
  { id: "size", label: "Size" },
  { id: "rotate", label: "Rotate" },
  { id: "speed", label: "Speed" },
  { id: "effects", label: "Effects" },
  { id: "text", label: "Text" },
  { id: "sound", label: "Sound" },
];

function ToolIcon({ id, muted }: { id: ToolId; muted: boolean }): ReactNode {
  const cls = "h-5 w-5";
  switch (id) {
    case "trim":
      return <Scissors className={cls} />;
    case "crop":
      return <Crop className={cls} />;
    case "size":
      return <Maximize2 className={cls} />;
    case "rotate":
      return <RotateCw className={cls} />;
    case "speed":
      return <Gauge className={cls} />;
    case "effects":
      return <Sparkles className={cls} />;
    case "text":
      return <Type className={cls} />;
    case "sound":
      return muted ? <VolumeX className={cls} /> : <Volume2 className={cls} />;
  }
}

/**
 * Desktop windows under about 760 px tall (a laptop with browser bars): tighter buttons, so all eight
 * tools fit down to about 650 px. Shorter still, the rail scrolls inside itself (thin scrollbar) and
 * never pushes the timeline out of the editor.
 */
const SHORT_DESKTOP_NAV = "[@media(min-width:1024px)_and_(max-height:760px)]:gap-0.5 [@media(min-width:1024px)_and_(max-height:760px)]:py-2";
const SHORT_DESKTOP_BUTTON = "[@media(min-width:1024px)_and_(max-height:760px)]:py-1";

/**
 * Tool buttons: a vertical rail on desktop, a horizontally scrollable bar on phones that snaps to its
 * buttons. On phones each button also opens the tool's sheet: `sheetOpen` says whether it is open
 * (for the active tool's `aria-expanded`; leave it out on desktop, where nothing opens).
 */
export function ToolRail({
  active,
  muted,
  sheetOpen,
  onSelect,
}: {
  active: ToolId;
  muted: boolean;
  sheetOpen?: boolean;
  onSelect: (t: ToolId) => void;
}) {
  return (
    <nav
      aria-label="Video tools"
      className={cn(
        "flex h-full snap-x snap-mandatory gap-1 overflow-x-auto border-t border-border bg-card/60 px-2 pb-[max(0.375rem,env(safe-area-inset-bottom))] pt-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        "lg:snap-none lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden lg:border-r lg:border-t-0 lg:px-1.5 lg:py-3 lg:[scrollbar-width:thin] lg:[&::-webkit-scrollbar]:block lg:[&::-webkit-scrollbar]:w-1.5",
        SHORT_DESKTOP_NAV
      )}
    >
      {TOOLS.map((t) => {
        const expanded = sheetOpen === undefined ? undefined : sheetOpen && active === t.id;
        return (
          <button
            key={t.id}
            type="button"
            data-tool={t.id}
            aria-pressed={active === t.id}
            aria-expanded={expanded}
            aria-controls={expanded ? "tool-sheet" : undefined}
            onClick={() => onSelect(t.id)}
            className={cn(
              "flex min-w-[64px] flex-1 snap-start flex-col items-center gap-1 rounded-xl px-2 py-2 text-[11px] font-medium transition-colors lg:min-w-0 lg:flex-none",
              SHORT_DESKTOP_BUTTON,
              active === t.id ? "bg-accent/15 text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <ToolIcon id={t.id} muted={muted} />
            {t.label}
          </button>
        );
      })}
    </nav>
  );
}
