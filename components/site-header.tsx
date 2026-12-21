"use client";

import { Aperture, ChevronDown } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FORMAT_PAIRS, PHOTO_TOOLS, type ToolItem } from "@/lib/formats";
import { VIDEO_TOOLS } from "@/lib/video-tools";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "@/components/theme-toggle";

type Section = "photo" | "video";

const MENUS: { id: Section; label: string; items: ToolItem[] }[] = [
  { id: "photo", label: "Photo", items: PHOTO_TOOLS },
  { id: "video", label: "Video", items: VIDEO_TOOLS },
];

const PHOTO_PATHS = new Set([...PHOTO_TOOLS.map((t) => t.href), ...FORMAT_PAIRS.map((p) => `/${p.slug}`)]);

/** "/resize/" and "/resize" are the same page (`trailingSlash: true`). */
const withoutSlash = (path: string) => (path.length > 1 ? path.replace(/\/+$/, "") : path);

/** The menu a page belongs to: the photo tools and format pairs, or anything under /video. */
function sectionOf(path: string): Section | null {
  if (path === "/video" || path.startsWith("/video/")) return "video";
  return PHOTO_PATHS.has(path) ? "photo" : null;
}

/**
 * Logo, the Photo and Video menus, and the theme toggle. Computers get two disclosure menus (Escape
 * or a click outside closes them, focus goes back to the button); phones get a labelled pill row per
 * group that scrolls sideways. The header only sticks to the top from `md` up: on phones the two rows
 * would take too much of the screen.
 */
export function SiteHeader() {
  const path = withoutSlash(usePathname() ?? "/");
  const section = sectionOf(path);
  const [open, setOpen] = useState<Section | null>(null);
  const menusRef = useRef<HTMLElement>(null);

  // A navigation closes the menu (a link's own click closes it too, for a link to the open page).
  useEffect(() => setOpen(null), [path]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(null);
      menusRef.current?.querySelector<HTMLElement>(`[data-menu="${open}"]`)?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (!menusRef.current?.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <header data-site-chrome className="glass relative top-0 z-40 border-x-0 border-t-0 md:sticky">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4">
        <Link href="/" aria-label="ZimonZa Photo & Video Tools, home" className="group flex items-center gap-2.5 font-semibold">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-accent to-accent2 text-accent-foreground shadow-glow transition-shadow group-hover:shadow-glow-lg">
            <Aperture className="h-[18px] w-[18px]" />
          </span>
          {/* Hidden between md and lg, where the menus need the room. */}
          <span className="hidden font-display tracking-tight sm:inline md:hidden lg:inline">
            ZimonZa <span className="text-muted-foreground">Photo &amp; Video Tools</span>
          </span>
        </Link>

        {/* Desktop menus */}
        <nav ref={menusRef} aria-label="Tools" className="hidden flex-1 items-center gap-1 md:flex">
          {MENUS.map((menu) => {
            const expanded = open === menu.id;
            const active = section === menu.id;
            return (
              <div key={menu.id} className="relative">
                <button
                  type="button"
                  data-menu={menu.id}
                  data-active={active}
                  aria-expanded={expanded}
                  aria-controls={`site-menu-${menu.id}`}
                  onClick={() => setOpen(expanded ? null : menu.id)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-sm transition-all duration-200",
                    active
                      ? "bg-accent/10 font-medium text-accent ring-1 ring-inset ring-accent/30"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    expanded && !active && "bg-muted text-foreground"
                  )}
                >
                  {menu.label}
                  <ChevronDown
                    aria-hidden
                    className={cn("h-3.5 w-3.5 transition-transform duration-200", expanded && "rotate-180")}
                  />
                </button>
                <div
                  id={`site-menu-${menu.id}`}
                  hidden={!expanded}
                  className={cn(
                    "absolute left-0 top-full z-50 mt-2 max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-card p-2 shadow-xl",
                    menu.id === "video" ? "w-[30rem]" : "w-80"
                  )}
                >
                  <ul className={cn("grid gap-0.5", menu.id === "video" && "grid-cols-2 sm:grid-cols-3")}>
                    {menu.items.map((item) => {
                      const current = path === item.href;
                      return (
                        <li key={item.href}>
                          <Link
                            href={item.href}
                            aria-current={current ? "page" : undefined}
                            onClick={() => setOpen(null)}
                            className={cn(
                              "block rounded-xl px-3 py-2 text-sm transition-colors",
                              current
                                ? "bg-accent/10 font-medium text-accent"
                                : "text-muted-foreground hover:bg-muted hover:text-foreground"
                            )}
                          >
                            {menu.id === "video" ? (
                              item.short
                            ) : (
                              <>
                                <span className="block font-medium text-foreground">{item.title}</span>
                                <span className="mt-0.5 block text-xs leading-relaxed">{item.description}</span>
                              </>
                            )}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <ThemeToggle />
        </div>
      </div>

      {/* Phones: a labelled pill row per group, each scrolling sideways. */}
      <div className="border-t border-border md:hidden">
        {MENUS.map((menu) => (
          <nav key={menu.id} aria-labelledby={`site-row-${menu.id}`} className="flex items-center">
            <span
              id={`site-row-${menu.id}`}
              className="w-16 shrink-0 pl-4 text-xs font-semibold tracking-wide text-muted-foreground"
            >
              {menu.label}
            </span>
            <div
              data-scroll-row
              className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto pr-4 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {menu.items.map((item) => {
                const current = path === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={current ? "page" : undefined}
                    className="flex min-h-11 shrink-0 items-center"
                  >
                    <span
                      className={cn(
                        "whitespace-nowrap rounded-full border px-3.5 py-1 text-sm transition-colors",
                        current
                          ? "border-accent/50 bg-accent/10 font-medium text-accent"
                          : "border-border text-muted-foreground hover:bg-muted"
                      )}
                    >
                      {item.short}
                    </span>
                  </Link>
                );
              })}
            </div>
          </nav>
        ))}
      </div>
    </header>
  );
}
