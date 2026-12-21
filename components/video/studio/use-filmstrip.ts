"use client";

import { useEffect, useState } from "react";
import type { VideoInfo } from "@/lib/video/engines/types";
import { makeFilmstrip } from "@/lib/video/filmstrip";

/** Thumbnail height in px: twice the strip's tallest height, so they stay sharp on dense screens. */
const THUMB_HEIGHT = 112;
/** Lets the preview start decoding before the strip competes for the CPU. */
const FILMSTRIP_DELAY_MS = 300;

export type Filmstrip = { kind: "loading" } | { kind: "failed" } | { kind: "ready"; urls: string[] };

/**
 * Thumbnails for one clip (`phoneCount` below the `lg` width, `desktopCount` above), built shortly
 * after it opens and revoked when the clip changes or the strip goes. A failure says so.
 */
export function useFilmstrip(file: File, info: VideoInfo, phoneCount: number, desktopCount: number): Filmstrip {
  const [strip, setStrip] = useState<Filmstrip>({ kind: "loading" });
  useEffect(() => {
    if (!info.readableByMediabunny) {
      setStrip({ kind: "failed" });
      return;
    }
    setStrip({ kind: "loading" });
    let cancelled = false;
    let urls: string[] = [];
    const count = window.matchMedia("(min-width: 1024px)").matches ? desktopCount : phoneCount;
    const timer = setTimeout(() => {
      makeFilmstrip(file, count, THUMB_HEIGHT)
        .catch(() => [] as Blob[])
        .then((blobs) => {
          if (cancelled) return;
          urls = blobs.map((b) => URL.createObjectURL(b));
          setStrip(urls.length ? { kind: "ready", urls } : { kind: "failed" });
        });
    }, FILMSTRIP_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [file, info, phoneCount, desktopCount]);
  return strip;
}
