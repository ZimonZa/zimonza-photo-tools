import type { Metadata } from "next";
import { VideoStudio } from "@/components/video/studio/video-studio";
import { SITE_URL } from "@/lib/site";

const TITLE = "Free Online Video Editor — Compress, Trim, Merge & More";
const DESCRIPTION =
  "Edit videos free in your browser: compress to a size in MB, trim, merge, crop, resize, change speed, add text, convert to MP4, GIF or MP3. No upload.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/video/` },
  openGraph: {
    type: "website",
    siteName: "ZimonZa Photo & Video Tools",
    url: `${SITE_URL}/video/`,
    title: TITLE,
    description: DESCRIPTION,
  },
};

export default function VideoRoute() {
  return <VideoStudio />;
}
