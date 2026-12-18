import type { Metadata } from "next";
import Link from "next/link";
import { PHOTO_TOOLS, type ToolItem } from "@/lib/formats";
import { VIDEO_TOOLS } from "@/lib/video-tools";

export const metadata: Metadata = {
  title: "About",
  description:
    "ZimonZa Photo & Video Tools is a free, private, in-browser toolkit to resize, crop, convert and compress photos, and to compress, trim, merge and edit videos.",
};

function ToolList({ tools }: { tools: ToolItem[] }) {
  return (
    <ul className="mt-3 space-y-2">
      {tools.map((tool) => (
        <li key={tool.href}>
          <Link href={tool.href} className="text-accent hover:underline">
            {tool.title}
          </Link>
          <span className="text-muted-foreground"> — {tool.description}</span>
        </li>
      ))}
    </ul>
  );
}

export default function AboutPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-bold tracking-tight">About</h1>
      <div className="mt-6 space-y-4 text-muted-foreground">
        <p>
          ZimonZa Photo &amp; Video Tools is a small, fast collection of photo
          and video utilities that run entirely in your browser. No sign-up, no
          watermarks, no uploads — just drop a file and get to work.
        </p>
        <p>
          Everything is processed on your own device using modern web
          technology, which keeps your photos and videos private and makes the
          tools free to use.
        </p>
      </div>

      <h2 className="mt-10 text-xl font-semibold">The tools</h2>
      <h3 className="mt-6 font-semibold">Photo tools</h3>
      <ToolList tools={PHOTO_TOOLS} />
      <h3 className="mt-6 font-semibold">Video tools</h3>
      <ToolList tools={VIDEO_TOOLS} />
    </div>
  );
}
