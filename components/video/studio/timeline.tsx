"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { ImageOff } from "lucide-react";
import type { VideoInfo } from "@/lib/video/engines/types";
import { EDIT_LIMITS, type TrimRange } from "@/lib/video/recipe";
import { dragTrim, formatTime, outputLength, timeToX, trimOrNull, xToTime } from "@/lib/video/timeline";
import { cn } from "@/lib/utils";
import { useVideoStore, type OrderedClip } from "@/store/useVideoStore";
import { AddClipButton, CLIPS_HINT, ClipNotice, ClipStrip } from "./clip-strip";
import { useClips } from "./use-clips";
import { useFilmstrip } from "./use-filmstrip";

const PHONE_THUMBS = 6;
const DESKTOP_THUMBS = 10;
const STEP_SEC = 0.1;
const BIG_STEP_SEC = 1;

const stepFor = (e: KeyboardEvent) => (e.shiftKey ? BIG_STEP_SEC : STEP_SEC) * (e.key === "ArrowLeft" ? -1 : 1);
const isArrow = (e: KeyboardEvent) => e.key === "ArrowLeft" || e.key === "ArrowRight";

interface HandleProps {
  which: "start" | "end";
  trim: TrimRange;
  durationSec: number;
  trackRef: RefObject<HTMLDivElement>;
  onChange(next: TrimRange, moved: "start" | "end"): void;
}

/** One trim handle: dragged with a mouse, finger or pen (pointer capture), moved with the arrow keys. */
function TrimHandle({ which, trim, durationSec, trackRef, onChange }: HandleProps) {
  const grab = useRef<number | null>(null);
  const value = trim[which];
  const label = which === "start" ? "Trim start" : "Trim end";

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    // Keep the spot of the handle that was grabbed under the pointer.
    grab.current = e.clientX - (rect.left + timeToX(value, durationSec, rect.width));
    e.currentTarget.focus();
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || grab.current === null) return;
    onChange(dragTrim(trim, which, xToTime(e.clientX - grab.current - rect.left, durationSec, rect.width), durationSec), which);
  };
  const release = (e: PointerEvent<HTMLDivElement>) => {
    grab.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!isArrow(e)) return;
    e.preventDefault();
    onChange(dragTrim(trim, which, value + stepFor(e), durationSec), which);
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuemin={which === "start" ? 0 : Math.min(durationSec, trim.start + STEP_SEC)}
      aria-valuemax={which === "start" ? Math.max(0, trim.end - STEP_SEC) : durationSec}
      aria-valuenow={value}
      aria-valuetext={formatTime(value)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={release}
      onPointerCancel={release}
      onKeyDown={onKeyDown}
      style={{ left: `${timeToX(value, durationSec, 100)}%` }}
      className={cn(
        // Hit areas reach outward from the value (start leftwards, end rightwards), so they never overlap.
        // Phones: 44 px wide for a finger (the strip is inset by as much, so they stay on screen).
        "group absolute inset-y-0 z-20 flex w-11 cursor-ew-resize touch-none items-center outline-none lg:w-7",
        which === "start" ? "-translate-x-full justify-end" : "justify-start"
      )}
    >
      <span
        aria-hidden
        className="h-[calc(100%_+_8px)] w-3.5 rounded-md bg-accent shadow-card group-focus-visible:ring-2 group-focus-visible:ring-ring lg:h-full lg:w-2.5 lg:rounded-sm"
      />
      <span
        aria-hidden
        className={cn("absolute h-5 w-px bg-accent-foreground/70", which === "start" ? "right-1.5 lg:right-1" : "left-1.5 lg:left-1")}
      />
    </div>
  );
}

/** The playhead line. Focusable, so the arrow keys step it by 0.1 s (Shift: 1 s). */
function PlayheadMarker({ now, duration, onSeek }: { now: number; duration: number; onSeek(t: number): void }) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!isArrow(e)) return;
    e.preventDefault();
    onSeek(Math.min(duration, Math.max(0, now + stepFor(e))));
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Playhead"
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={now}
      aria-valuetext={formatTime(now)}
      onKeyDown={onKeyDown}
      style={{ left: `${timeToX(now, duration, 100)}%` }}
      className="pointer-events-none absolute -inset-y-1 z-10 w-0.5 -translate-x-1/2 rounded-full bg-white shadow-card outline-none focus-visible:ring-2 focus-visible:ring-ring"
    />
  );
}

/** The active clip's track: thumbnails, two trim handles with the cut-away parts shaded, and a playhead moved by clicking or dragging. */
function TrimTrack({ clip, info, compact }: { clip: OrderedClip; info: VideoInfo; compact: boolean }) {
  const currentTime = useVideoStore((s) => s.currentTime);
  const setTrim = useVideoStore((s) => s.setTrim);
  const seek = useVideoStore((s) => s.seek);
  const strip = useFilmstrip(clip.file, info, PHONE_THUMBS, DESKTOP_THUMBS);
  const trackRef = useRef<HTMLDivElement>(null);
  const scrubbing = useRef(false);
  const duration = info.durationSec;
  const range = clip.trim ?? { start: 0, end: duration };
  const startPct = timeToX(range.start, duration, 100);
  const endPct = timeToX(range.end, duration, 100);

  const change = (next: TrimRange, moved: "start" | "end") => setTrim(trimOrNull(next, duration, moved));
  const seekToX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (rect) seek(xToTime(clientX - rect.left, duration, rect.width));
  };

  return (
    <div className="px-8 lg:px-4">
      <div
        ref={trackRef}
        data-testid="timeline-track"
        onPointerDown={(e) => {
          scrubbing.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          seekToX(e.clientX);
        }}
        onPointerMove={(e) => scrubbing.current && seekToX(e.clientX)}
        onPointerUp={(e) => {
          scrubbing.current = false;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
        }}
        onPointerCancel={() => (scrubbing.current = false)}
        className={cn(
          "relative h-12 cursor-pointer touch-none select-none",
          // Touch screens at lg: the compact track is 36 px (see the strip's 44 px targets in `Timeline`).
          compact ? "lg:h-10 [@media(min-width:1024px)_and_(pointer:coarse)]:h-9" : "lg:h-14"
        )}
      >
        <div className="absolute inset-0 flex overflow-hidden rounded-md bg-muted" aria-hidden>
          {strip.kind === "ready" ? (
            strip.urls.map((u, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={u} alt="" draggable={false} className="h-full min-w-0 flex-1 object-cover" />
            ))
          ) : strip.kind === "loading" ? (
            <div className="h-full w-full animate-pulse bg-border" />
          ) : (
            <span className="flex h-full w-full items-center justify-center gap-1.5 text-xs text-muted-foreground">
              <ImageOff className="h-3.5 w-3.5 shrink-0" aria-hidden />
              No thumbnails for this video
            </span>
          )}
          <div className="absolute inset-y-0 left-0 bg-black/60" style={{ width: `${startPct}%` }} />
          <div className="absolute inset-y-0 right-0 bg-black/60" style={{ width: `${100 - endPct}%` }} />
        </div>
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 rounded-sm border-y-2 border-accent"
          style={{ left: `${startPct}%`, width: `${endPct - startPct}%` }}
        />
        <PlayheadMarker now={Math.min(duration, Math.max(0, currentTime))} duration={duration} onSeek={seek} />
        <TrimHandle which="start" trim={range} durationSec={duration} trackRef={trackRef} onChange={change} />
        <TrimHandle which="end" trim={range} durationSec={duration} trackRef={trackRef} onChange={change} />
      </div>
    </div>
  );
}

/** Start, selected length (and how long it plays after speed and loop) and end of the only clip's trim. */
function TrimLabels({ clip, info }: { clip: OrderedClip; info: VideoInfo }) {
  const speed = useVideoStore((s) => s.recipe.speed);
  const loop = useVideoStore((s) => s.recipe.loop);
  const range = clip.trim ?? { start: 0, end: info.durationSec };
  // The handles stay in the clip's own time; speed and loop change how long the result plays.
  const selected = range.end - range.start;
  const plays = outputLength({ trim: range, speed, loop }, info.durationSec);
  return (
    <div className="flex items-center justify-between px-8 text-xs tabular-nums text-muted-foreground lg:px-4">
      <span>{formatTime(range.start)}</span>
      <span>
        {formatTime(selected)} selected
        {formatTime(plays) !== formatTime(selected) && ` · plays ${formatTime(plays)}`}
      </span>
      <span>{formatTime(range.end)}</span>
    </div>
  );
}

/** How long the "only the first N were added" notice stays. */
const LEFT_OUT_MS = 6000;

/**
 * The timeline under the preview. One clip: its trim labels and filmstrip track with "+ Add clip"
 * beside it. More clips: the clip strip (blocks in play order, reorder, remove, add), a hint, and
 * the active clip's track, or a notice while that clip is being read or can't be. Trim handles
 * covering the whole clip store `null`.
 */
export function Timeline() {
  const { clips, active, activeClip } = useClips();
  const [leftOut, setLeftOut] = useState(0);
  useEffect(() => {
    if (!leftOut) return;
    const timer = setTimeout(() => setLeftOut(0), LEFT_OUT_MS);
    return () => clearTimeout(timer);
  }, [leftOut]);
  if (!activeClip) return null;
  const info = activeClip.status === "ready" ? activeClip.info : null;
  const notice = leftOut > 0 && (
    <span role="status">
      You can join up to {EDIT_LIMITS.maxClips} clips; {leftOut === 1 ? "1 file was" : `${leftOut} files were`} left out.
    </span>
  );

  if (clips.length === 1 && info) {
    return (
      <div className="mx-auto flex w-full max-w-5xl items-end gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <TrimLabels clip={activeClip} info={info} />
          <TrimTrack key={activeClip.id} clip={activeClip} info={info} compact={false} />
        </div>
        <AddClipButton className="h-12 w-11 lg:h-14 lg:w-auto lg:px-3" onLeftOut={setLeftOut} />
      </div>
    );
  }

  return (
    // Touch screens at lg: 44 px strip targets, so the gaps and the track give up 6 px to keep the 104 px row.
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-1 [@media(min-width:1024px)_and_(pointer:coarse)]:gap-0.5">
      <ClipStrip onLeftOut={setLeftOut} />
      <p className="text-[11px] leading-[14px] text-muted-foreground lg:truncate lg:text-xs lg:leading-4">{notice || CLIPS_HINT}</p>
      {info ? (
        <TrimTrack key={activeClip.id} clip={activeClip} info={info} compact />
      ) : (
        <ClipNotice clip={activeClip} index={active} className="h-12 text-xs lg:h-10 [@media(min-width:1024px)_and_(pointer:coarse)]:h-9" />
      )}
    </div>
  );
}
