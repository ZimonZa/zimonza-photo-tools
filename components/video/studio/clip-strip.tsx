"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2, Plus, Trash2 } from "lucide-react";
import type { VideoInfo } from "@/lib/video/engines/types";
import { EDIT_LIMITS } from "@/lib/video/recipe";
import { formatTime, playedLength } from "@/lib/video/timeline";
import { cn } from "@/lib/utils";
import { canMoveClip, canRemoveClip, useVideoStore, type OrderedClip } from "@/store/useVideoStore";
import { useClips } from "./use-clips";
import { useFilmstrip } from "./use-filmstrip";
import { VIDEO_ACCEPT } from "./video-dropzone";

const ACCEPT = ["video/*", ...VIDEO_ACCEPT["video/*"]].join(",");
/** How far (px) a press on a clip travels before it is a drag rather than a tap. */
const DRAG_START_PX = 6;
const BLOCK_THUMBS_PHONE = 2;
const BLOCK_THUMBS_DESKTOP = 3;
/** Half the gap between blocks (`gap-1`), where the drop line sits. */
const HALF_GAP_PX = 2;
/**
 * A Remove clip press this soon (ms) after the last one is the same press again (a double tap or a
 * held Enter), not another removal: by then the next clip is active and would go too.
 */
export const REMOVE_REPEAT_MS = 500;

/** Shown under the strip while there is more than one clip. */
export const CLIPS_HINT = "Clips play in this order. Trim and crop are per clip; everything else applies to the whole video.";

/** Seconds of the clip that play; 0 until it has been read. */
const lengthOf = (clip: OrderedClip) => (clip.info ? playedLength({ trim: clip.trim, durationSec: clip.info.durationSec }) : 0);

/** "Clip 2 of 3: trip.mp4, 0:04.0": a block's name for screen readers. */
function clipLabel(clip: OrderedClip, index: number, count: number): string {
  const state = clip.status === "error" ? "can't be read" : clip.status === "ready" ? formatTime(lengthOf(clip)) : "being read";
  return `Clip ${index + 1} of ${count}: ${clip.file.name}, ${state}`;
}

/**
 * "+ Add clip": picks one or more videos to join after the last clip. It is disabled once there are
 * `EDIT_LIMITS.maxClips` clips; files past the room left are counted through `onLeftOut`.
 */
export function AddClipButton({ className, onLeftOut }: { className?: string; onLeftOut(files: number): void }) {
  const input = useRef<HTMLInputElement>(null);
  const count = useVideoStore((s) => s.clips.length + 1);
  const addClips = useVideoStore((s) => s.addClips);
  const room = EDIT_LIMITS.maxClips - count;
  const add = (files: File[]) => {
    if (files.length > room) onLeftOut(files.length - room);
    void addClips(files);
  };
  return (
    <>
      <button
        type="button"
        aria-label="Add clip"
        title={room > 0 ? "Add clips to play after this one" : `You can join up to ${EDIT_LIMITS.maxClips} clips.`}
        disabled={room <= 0}
        onClick={() => input.current?.click()}
        className={cn(
          "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-dashed border-border-strong text-sm font-medium transition-colors hover:border-accent/60 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
      >
        <Plus className="h-4 w-4" aria-hidden />
        <span className="max-lg:hidden">Add clip</span>
      </button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          // Cleared, so picking the same file again still adds it.
          e.currentTarget.value = "";
          if (files.length) add(files);
        }}
      />
    </>
  );
}

/** The active clip while it isn't ready: being read, its preview being made, or why it can't be used. */
export function ClipNotice({ clip, index, className }: { clip: OrderedClip; index: number; className?: string }) {
  if (clip.status === "error") {
    return (
      <p role="alert" className={cn("flex items-center justify-center gap-2 px-3 text-center text-amber-700 dark:text-amber-500", className)}>
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
        <span>
          Clip {index + 1} can&apos;t be used: {clip.error} Remove it to export.
        </span>
      </p>
    );
  }
  return (
    <p role="status" className={cn("flex items-center justify-center gap-2 px-3 text-muted-foreground", className)}>
      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden />
      {clip.status === "preparing-preview" ? "Preparing preview…" : `Reading clip ${index + 1}…`}
    </p>
  );
}

/** Which clip the Trim and Crop tools edit ("Clip 2 of 3: trip.mp4"); nothing while there is one clip. */
export function ActiveClipLine() {
  const { clips, active, activeClip } = useClips();
  if (clips.length < 2 || !activeClip) return null;
  return (
    <p className="text-xs text-muted-foreground">
      <span className="font-medium text-foreground">
        Clip {active + 1} of {clips.length}:
      </span>{" "}
      <span className="break-all">{activeClip.file.name}</span>. Pick another clip in the strip to edit it.
    </p>
  );
}

function BlockThumbs({ file, info }: { file: File; info: VideoInfo }) {
  const strip = useFilmstrip(file, info, BLOCK_THUMBS_PHONE, BLOCK_THUMBS_DESKTOP);
  if (strip.kind !== "ready") return <span className={cn("h-full w-full bg-border", strip.kind === "loading" && "animate-pulse")} />;
  return (
    <>
      {strip.urls.map((u, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={i} src={u} alt="" draggable={false} className="h-full min-w-0 flex-1 object-cover" />
      ))}
    </>
  );
}

/** One block's caption: the name, then the played length (or why there is none yet). */
function BlockCaption({ clip }: { clip: OrderedClip }) {
  const state =
    clip.status === "error" ? (
      <span className="inline-flex items-center gap-0.5 text-amber-300">
        <AlertTriangle className="h-3 w-3" aria-hidden />
        Can&apos;t read
      </span>
    ) : clip.status === "ready" ? (
      formatTime(lengthOf(clip))
    ) : (
      <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
    );
  return (
    <span className="absolute inset-0 flex flex-col justify-center bg-black/45 px-1.5 text-left text-[11px] leading-tight text-white lg:flex-row lg:items-center lg:justify-between lg:gap-1">
      <span className="truncate">{clip.file.name}</span>
      <span className="shrink-0 tabular-nums">{state}</span>
    </span>
  );
}

function StripButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 lg:h-9 lg:w-9 [@media(min-width:1024px)_and_(pointer:coarse)]:h-11 [@media(min-width:1024px)_and_(pointer:coarse)]:w-11"
    >
      {children}
    </button>
  );
}

/**
 * The merge's clips in play order: one block per clip, as wide as its trimmed length but never
 * narrower than a tap, scrolling sideways when they don't fit. Tapping a block makes it the active
 * clip; dragging one with a mouse or pen moves it, with a line where it will land. Move left, Move
 * right and Remove clip act on the active clip (for keyboards and phones), then "+ Add clip".
 */
export function ClipStrip({ onLeftOut }: { onLeftOut(files: number): void }) {
  const { clips, active } = useClips();
  const selectClip = useVideoStore((s) => s.selectClip);
  const moveClip = useVideoStore((s) => s.moveClip);
  const removeClip = useVideoStore((s) => s.removeClip);
  const listRef = useRef<HTMLOListElement>(null);
  const items = useRef<(HTMLLIElement | null)[]>([]);
  /** A mouse or pen press on a block, captured from the start so its release or cancel always comes back. */
  const press = useRef<{ from: number; pointerId: number; x: number; dragging: boolean; el: HTMLElement } | null>(null);
  /** A drop (or a cancelled drag) is followed by a click on the dragged block; that click isn't a tap. */
  const skipClick = useRef(false);
  /** When Remove clip was last pressed (`performance.now()`), counted or not. */
  const lastRemovePress = useRef(-Infinity);
  const [drag, setDrag] = useState<{ from: number; gap: number } | null>(null);
  const dragging = drag !== null;

  // A clip not read yet takes the average width, so the strip doesn't jump much when it is.
  const ready = clips.filter((c) => c.info);
  const unknownWeight = ready.length ? ready.reduce((sum, c) => sum + lengthOf(c), 0) / ready.length : 1;

  // Keep the active block in view (phones fit about two and a half), after a selection or a move.
  // Only the strip scrolls; the editor around it never does.
  const order = clips.map((c) => c.id).join();
  useEffect(() => {
    const list = listRef.current;
    const item = items.current[active];
    if (!list || !item) return;
    const left = item.offsetLeft;
    const right = left + item.offsetWidth;
    if (left < list.scrollLeft) list.scrollLeft = left;
    else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth;
  }, [active, order]);

  /** Forget the press (and any drag, which moves nothing), releasing its pointer. */
  const dropPress = useCallback(() => {
    const p = press.current;
    press.current = null;
    setDrag(null);
    if (p?.el.hasPointerCapture(p.pointerId)) p.el.releasePointerCapture(p.pointerId);
  }, []);

  // Escape cancels a drag.
  useEffect(() => {
    if (!dragging) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      skipClick.current = true;
      dropPress();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dragging, dropPress]);

  /** The gap under the pointer: 0 before the first block, `clips.length` after the last. */
  const gapAt = (clientX: number) => {
    const i = clips.findIndex((_, k) => {
      const r = items.current[k]?.getBoundingClientRect();
      return r !== undefined && clientX < r.left + r.width / 2;
    });
    return i === -1 ? clips.length : i;
  };
  const landing = (from: number, gap: number) => (gap > from ? gap - 1 : gap);

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>, index: number) => {
    skipClick.current = false;
    dropPress();
    // A finger scrolls the strip (phones move clips with the buttons); a mouse or pen drags.
    if (e.button !== 0 || e.pointerType === "touch") return;
    // Captured now, not once it moves: a release anywhere still ends the press (the click still comes).
    e.currentTarget.setPointerCapture(e.pointerId);
    press.current = { from: index, pointerId: e.pointerId, x: e.clientX, dragging: false, el: e.currentTarget };
  };
  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const p = press.current;
    if (!p || p.pointerId !== e.pointerId) return;
    // The button came up where we never heard of it: there is no drag.
    if ((e.buttons & 1) === 0) {
      dropPress();
      return;
    }
    if (!p.dragging) {
      if (Math.abs(e.clientX - p.x) < DRAG_START_PX) return;
      p.dragging = true;
    }
    setDrag({ from: p.from, gap: gapAt(e.clientX) });
  };
  const endPress = (e: PointerEvent<HTMLButtonElement>, drop: boolean) => {
    const p = press.current;
    if (!p || p.pointerId !== e.pointerId) return;
    dropPress();
    if (!p.dragging) return;
    skipClick.current = true;
    if (!drop) return;
    const to = landing(p.from, gapAt(e.clientX));
    if (!canMoveClip(clips, p.from, to)) return;
    moveClip(p.from, to);
    selectClip(to);
  };

  const dropTo = drag ? landing(drag.from, drag.gap) : -1;
  const dropLine = drag && dropTo !== drag.from && canMoveClip(clips, drag.from, dropTo) ? lineAt(drag.gap) : null;
  function lineAt(gap: number): number | null {
    const next = items.current[gap];
    if (gap < clips.length && next) return next.offsetLeft - HALF_GAP_PX;
    const last = items.current[clips.length - 1];
    return last ? last.offsetLeft + last.offsetWidth + HALF_GAP_PX : null;
  }

  // A press within REMOVE_REPEAT_MS of the last is ignored and starts the wait again, so a double tap or
  // a held key removes one clip. The button stays enabled and focused for the next real press.
  const remove = () => {
    const now = performance.now();
    const repeat = now - lastRemovePress.current < REMOVE_REPEAT_MS;
    lastRemovePress.current = now;
    if (!repeat) removeClip(active);
  };

  return (
    <div className="flex items-center gap-2">
      <ol
        ref={listRef}
        aria-label="Clips"
        className="relative flex min-w-0 flex-1 touch-pan-x gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:thin]"
      >
        {clips.map((clip, i) => (
          <li
            key={clip.id}
            ref={(el) => {
              items.current[i] = el;
            }}
            style={{ flexGrow: clip.info ? lengthOf(clip) : unknownWeight }}
            className="min-w-16 shrink-0 basis-0 lg:min-w-14"
          >
            <button
              type="button"
              aria-pressed={i === active}
              aria-label={clipLabel(clip, i, clips.length)}
              title={clip.error ?? clip.file.name}
              onPointerDown={(e) => onPointerDown(e, i)}
              onPointerMove={onPointerMove}
              onPointerUp={(e) => endPress(e, true)}
              onPointerCancel={(e) => endPress(e, false)}
              onLostPointerCapture={(e) => endPress(e, false)}
              onClick={() => {
                if (skipClick.current) skipClick.current = false;
                else selectClip(i);
              }}
              className={cn(
                "group relative flex h-11 w-full cursor-pointer select-none overflow-hidden rounded-md bg-muted outline-none lg:h-9 [@media(min-width:1024px)_and_(pointer:coarse)]:h-11",
                drag?.from === i && "opacity-50"
              )}
            >
              {clip.status === "ready" && clip.info && <BlockThumbs file={clip.file} info={clip.info} />}
              <BlockCaption clip={clip} />
              {/* Drawn on top (the strip's scrolling would cut off a ring outside the block). */}
              <span
                aria-hidden
                className={cn(
                  "pointer-events-none absolute inset-0 rounded-md border-2 group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:-outline-offset-4 group-focus-visible:outline-white",
                  i === active ? "border-accent" : clip.status === "error" ? "border-amber-500/70" : "border-transparent"
                )}
              />
            </button>
          </li>
        ))}
        {dropLine !== null && (
          <li
            aria-hidden
            data-testid="clip-drop-line"
            className="pointer-events-none absolute inset-y-0 w-[3px] -translate-x-1/2 rounded-full bg-accent"
            style={{ left: dropLine }}
          />
        )}
      </ol>
      <div className="flex shrink-0 items-center gap-1">
        <StripButton label="Move left" disabled={!canMoveClip(clips, active, active - 1)} onClick={() => moveClip(active, active - 1)}>
          <ChevronLeft className="h-4 w-4" aria-hidden />
        </StripButton>
        <StripButton label="Move right" disabled={!canMoveClip(clips, active, active + 1)} onClick={() => moveClip(active, active + 1)}>
          <ChevronRight className="h-4 w-4" aria-hidden />
        </StripButton>
        <StripButton label="Remove clip" disabled={!canRemoveClip(clips, active)} onClick={remove}>
          <Trash2 className="h-4 w-4" aria-hidden />
        </StripButton>
        <AddClipButton className="h-11 w-11 lg:h-9 lg:w-auto lg:px-3 [@media(min-width:1024px)_and_(pointer:coarse)]:h-11" onLeftOut={onLeftOut} />
      </div>
    </div>
  );
}
