import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy",
  description:
    "ZimonZa Photo & Video Tools processes every photo and video locally in your browser. Your files are never uploaded to a server.",
};

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-bold tracking-tight">Privacy</h1>
      <div className="mt-6 space-y-4 text-muted-foreground">
        <p>
          ZimonZa Photo &amp; Video Tools is built around a simple principle:
          your photos and videos belong to you. Every resize, crop, conversion
          and compression happens entirely inside your web browser.
        </p>
        <p>
          Videos are processed on your device too. Compressing, trimming,
          merging or converting a video runs on your own phone or computer, and
          the video is never sent anywhere. When a video needs the backup video
          engine, the page downloads that engine&apos;s code once; your video
          stays where it is.
        </p>
        <p>
          We do not upload, store, or transmit your photos or videos to any
          server. There is no account to create and no file is ever sent over
          the network for processing. When you close the tab, nothing remains.
        </p>
        <p>
          Because the work is done on your device, the photo tools also keep
          working offline once the page has loaded.
        </p>
      </div>
    </div>
  );
}
