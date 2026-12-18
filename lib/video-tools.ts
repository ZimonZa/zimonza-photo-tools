import type { ToolItem } from "@/lib/formats";

/** Video tool routes used by the header menus, the home page and the footer: the editor first, then menu order. */
export const VIDEO_TOOLS: ToolItem[] = [
  {
    href: "/video",
    title: "Video Editor",
    short: "Editor",
    description: "Every video tool in one editor: trim, crop, resize, sound, then export.",
  },
  {
    href: "/video/compress",
    title: "Compress Video",
    short: "Compress",
    description: "Shrink a video to a quality level or under a size in MB.",
  },
  {
    href: "/video/trim",
    title: "Trim Video",
    short: "Trim",
    description: "Cut the start and end off a clip and keep the part you want.",
  },
  {
    href: "/video/merge",
    title: "Merge Videos",
    short: "Merge",
    description: "Join several clips into one video, in the order you choose.",
  },
  {
    href: "/video/resize",
    title: "Resize Video",
    short: "Resize",
    description: "Make a video smaller or fit Instagram, Stories, YouTube and more.",
  },
  {
    href: "/video/crop",
    title: "Crop Video",
    short: "Crop",
    description: "Cut away the edges, or crop to square, portrait or widescreen.",
  },
  {
    href: "/video/convert",
    title: "Video Converter",
    short: "Convert",
    description: "Turn MOV, MKV, AVI and more into MP4 or WebM.",
  },
  {
    href: "/video/speed",
    title: "Change Video Speed",
    short: "Speed",
    description: "Speed a video up or slow it down, keeping the voice natural.",
  },
  {
    href: "/video/reverse",
    title: "Reverse Video",
    short: "Reverse",
    description: "Play a clip backwards.",
  },
  {
    href: "/video/loop",
    title: "Loop Video",
    short: "Loop",
    description: "Repeat a clip several times in one file.",
  },
  {
    href: "/video/rotate",
    title: "Rotate Video",
    short: "Rotate",
    description: "Turn a sideways or upside-down video the right way, or mirror it.",
  },
  {
    href: "/video/split",
    title: "Split Video",
    short: "Split",
    description: "Cut a long video into parts of equal length, e.g. for WhatsApp Status.",
  },
  {
    href: "/video/mute",
    title: "Mute Video",
    short: "Mute",
    description: "Remove the sound from a video.",
  },
  {
    href: "/video/volume",
    title: "Change Video Volume",
    short: "Volume",
    description: "Make a video louder or quieter, with optional fades.",
  },
  {
    href: "/video/text",
    title: "Add Text to Video",
    short: "Text",
    description: "Put a caption or a watermark on a video.",
  },
  {
    href: "/video/to-gif",
    title: "Video to GIF",
    short: "To GIF",
    description: "Turn a short clip into an animated GIF.",
  },
  {
    href: "/video/to-mp3",
    title: "Video to MP3",
    short: "To MP3",
    description: "Save the sound of a video as an MP3.",
  },
  {
    href: "/video/frame",
    title: "Save a Frame",
    short: "Save frame",
    description: "Save one frame of a video as a JPG or PNG photo.",
  },
];

/** The tools the home page shows in its video grid. */
export const HOME_VIDEO_TOOLS: ToolItem[] = [
  "/video/compress",
  "/video/trim",
  "/video/merge",
  "/video/resize",
  "/video/crop",
  "/video/convert",
  "/video/to-gif",
  "/video/to-mp3",
].map((href) => VIDEO_TOOLS.find((t) => t.href === href)!);
