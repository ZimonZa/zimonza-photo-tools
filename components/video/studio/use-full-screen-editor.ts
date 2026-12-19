"use client";

import { useEffect, useLayoutEffect } from "react";

/**
 * Set on `<html>` while a video is open. `globals.css` then hides the site header and footer below
 * `lg` (the editor fills the screen on phones) and a landing page's intro and FAQ at every size.
 */
export const VIDEO_EDITING_ATTR = "data-video-editing";

// The studio is prerendered on the server, where layout effects don't run (and React warns).
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * While `active` (a file is open, in any state past the dropzone), mark `<html>` with
 * `VIDEO_EDITING_ATTR`; clear it when the file is closed and on unmount. It is set before paint,
 * so the editor's first frame already has its final height. The page also scrolls to the top: on a
 * desktop landing page the intro collapses but the footer stays, so a scroll offset from reading the
 * FAQ would otherwise leave the editor's top bar under the sticky header.
 */
export function useFullScreenEditor(active: boolean): void {
  useIsomorphicLayoutEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    root.setAttribute(VIDEO_EDITING_ATTR, "");
    window.scrollTo({ top: 0, left: 0, behavior: "instant" }); // not the page's smooth scrolling
    return () => root.removeAttribute(VIDEO_EDITING_ATTR);
  }, [active]);
}
