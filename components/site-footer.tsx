import Link from "next/link";
import type { ReactNode } from "react";
import { Aperture, ShieldCheck } from "lucide-react";
import { PHOTO_TOOLS } from "@/lib/formats";
import { VIDEO_TOOLS } from "@/lib/video-tools";
import { cn } from "@/lib/utils";

const LINK = "text-muted-foreground transition-colors hover:text-accent";

function FooterGroup({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <div>
      <p className="font-display text-sm font-semibold tracking-tight">{title}</p>
      <ul className={cn("mt-3 grid gap-y-2.5", className)}>{children}</ul>
    </div>
  );
}

export function SiteFooter() {
  return (
    <footer data-site-chrome className="relative mt-24">
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/40 to-transparent" />
      <div className="mx-auto max-w-6xl px-4 py-12">
        <div className="flex flex-col gap-10 lg:flex-row lg:justify-between">
          <div className="max-w-sm">
            <p className="flex items-center gap-2 font-display font-semibold tracking-tight">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-accent to-accent2 text-accent-foreground">
                <Aperture className="h-4 w-4" />
              </span>
              ZimonZa Photo &amp; Video Tools
            </p>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              Resize, crop, convert and compress photos, and compress, trim
              and edit videos, right in your browser. Your files never leave
              your device.
            </p>
            <p className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-3 py-1 text-xs text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-accent" />
              100% private &amp; processed on-device
            </p>
          </div>

          <nav aria-label="Footer" className="grid grid-cols-1 gap-x-10 gap-y-8 text-sm sm:grid-cols-[1fr_2fr_1fr]">
            <FooterGroup title="Photo tools">
              {PHOTO_TOOLS.map((tool) => (
                <li key={tool.href}>
                  <Link href={tool.href} className={LINK}>
                    {tool.title}
                  </Link>
                </li>
              ))}
            </FooterGroup>
            <FooterGroup title="Video tools" className="grid-cols-2 gap-x-6">
              {VIDEO_TOOLS.map((tool) => (
                <li key={tool.href}>
                  <Link href={tool.href} className={LINK}>
                    {tool.title}
                  </Link>
                </li>
              ))}
            </FooterGroup>
            <FooterGroup title="ZimonZa">
              <li>
                <Link href="/about" className={LINK}>
                  About
                </Link>
              </li>
              <li>
                <Link href="/privacy" className={LINK}>
                  Privacy
                </Link>
              </li>
            </FooterGroup>
          </nav>
        </div>

        <p className="mt-10 text-xs text-muted-foreground">
          © {new Date().getFullYear()} ZimonZa. All rights reserved.
        </p>
      </div>
    </footer>
  );
}
