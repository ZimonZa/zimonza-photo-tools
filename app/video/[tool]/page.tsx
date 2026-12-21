import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ToolPage } from "@/components/tool-page";
import { VideoStudio } from "@/components/video/studio/video-studio";
import { SITE_URL } from "@/lib/site";
import { VIDEO_TOOL_PAGES } from "@/lib/video-tools";

// Static export: only the listed pages exist; anything else under /video/ is a 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return VIDEO_TOOL_PAGES.map((page) => ({ tool: page.slug }));
}

export function generateMetadata({ params }: { params: { tool: string } }): Metadata {
  const page = VIDEO_TOOL_PAGES.find((p) => p.slug === params.tool);
  if (!page) return {};
  const url = `${SITE_URL}/video/${page.slug}/`;
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      siteName: "ZimonZa Photo & Video Tools",
      url,
      title: page.title,
      description: page.description,
    },
  };
}

/** A video tool's landing page: its own title, intro and FAQ around the editor, opened on its tool. */
export default function VideoToolRoute({ params }: { params: { tool: string } }) {
  const page = VIDEO_TOOL_PAGES.find((p) => p.slug === params.tool);
  if (!page) notFound();

  return (
    <ToolPage title={page.h1} description={page.intro} faqs={page.faqs} variant="editor">
      <VideoStudio initialTool={page.tool} intent={page.intent} container={page.container} />
    </ToolPage>
  );
}
