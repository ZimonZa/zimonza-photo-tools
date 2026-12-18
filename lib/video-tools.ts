import type { Faq } from "@/components/tool-page";
import type { ToolItem } from "@/lib/formats";
import { EDIT_LIMITS, type Container } from "@/lib/video/recipe";
import type { VideoIntent } from "@/store/useVideoStore";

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

/**
 * Studio tool ids a landing page can open the editor on. The editor checks each one against its tool
 * rail at runtime, so a page whose tool isn't on the rail yet simply opens on Trim.
 */
export const VIDEO_PAGE_TOOL_IDS = ["trim", "crop", "size", "rotate", "speed", "effects", "text", "sound"] as const;
export type VideoPageTool = (typeof VIDEO_PAGE_TOOL_IDS)[number];

/** One search landing page under /video/<slug>: its copy, and what the editor opens with. */
export interface VideoToolPage {
  slug: string;
  /** The page's <title> (the layout's template adds the site name). */
  title: string;
  /** Meta description. */
  description: string;
  h1: string;
  intro: string;
  /** The editor tool picked when the page opens. */
  tool: VideoPageTool;
  intent?: VideoIntent;
  /** Output format for the convert pages, applied when a file opens. */
  container?: Container;
  faqs: Faq[];
}

const L = EDIT_LIMITS;
const MAX_VOLUME_PCT = L.maxVolume * 100;
const REVERSE_MAX_MIN = L.reverseMaxSec / 60;

export const VIDEO_TOOL_PAGES: VideoToolPage[] = [
  {
    slug: "compress",
    title: "Compress Video to a Target Size — Free, No Upload",
    description:
      "Make a video smaller for WhatsApp, email or a form upload. Pick a quality or type a size in MB, and the result is never bigger. No upload needed.",
    h1: "Compress a Video to Any Size",
    intro:
      "Too big to send or upload? Drop your video, then pick a quality level or type the size you need in MB, like 16 MB for WhatsApp or 2 MB for a form. The editor finds the best quality that fits, and the file never goes over the size you asked for.",
    tool: "size",
    intent: "compress",
    faqs: [
      {
        q: "How do I make a video smaller than a certain size?",
        a: "In the export, choose a target size and type it in MB. The tool lowers the picture quality, and the resolution if it has to, until the video fits, so the file is never over your limit. Very long clips at very small sizes can look soft; trimming first helps.",
      },
      {
        q: "What does MB mean here?",
        a: "Here 1 MB is 1,000,000 bytes, the smaller of the two common meanings, so a video that fits here also fits forms that count 1 MB as 1,048,576 bytes.",
      },
      {
        q: "Will the compressed video play on any phone?",
        a: "Yes. The result is an MP4 with H.264 video and AAC sound, the format that plays on iPhone, Android, WhatsApp, Instagram and every computer.",
      },
      {
        q: "Is my video uploaded to compress it?",
        a: "No. The compression runs in your browser on your own phone or computer. The video never leaves your device.",
      },
    ],
  },
  {
    slug: "trim",
    title: "Trim Video Online — Cut the Start and End, Free",
    description:
      "Cut the boring start and end off a video right in your browser. Drag the handles, check the preview, save the part you want. No upload, no watermark.",
    h1: "Trim a Video",
    intro:
      "Drop a clip and drag the two handles on the timeline to where it should start and end, or type the exact times. The preview plays only the part you keep, so you can get it right before you save. The trimmed video downloads as an MP4 that plays everywhere.",
    tool: "trim",
    faqs: [
      {
        q: "How do I cut the beginning or end off a video?",
        a: "Drop the video, then drag the left handle to the new start and the right handle to the new end. Press play to check it, then Export. Only the part between the handles is saved.",
      },
      {
        q: "Does trimming lower the quality?",
        a: "The part you keep is encoded again. Choose the highest quality level in the export to stay as close to the original as possible, or a target size if it has to be small.",
      },
      {
        q: "Can I trim a video on my phone?",
        a: "Yes. The handles are made for fingers, and the editor works in the browser on Android phones and iPhones.",
      },
      { q: "Is my video uploaded?", a: "No. Trimming happens in your browser and the video stays on your device the whole time." },
    ],
  },
  {
    slug: "merge",
    title: "Merge Videos Online — Join Clips into One, Free",
    description: `Join up to ${L.maxClips} clips into one video in the order you choose, trimming each one first. Free and private: nothing is uploaded.`,
    h1: "Merge Videos into One",
    intro: `Add up to ${L.maxClips} clips with the + on the timeline, drag them into order, and trim each one so only the good parts stay. They play one after another in a single video. Clips filmed in different sizes are fitted into one frame, with a crop or a blurred background.`,
    tool: "trim",
    intent: "merge",
    faqs: [
      {
        q: "How many videos can I merge at once?",
        a: `Up to ${L.maxClips} clips in one video. For a longer film, merge in batches and then merge the results.`,
      },
      {
        q: "Can I merge a portrait video with a landscape one?",
        a: "Yes. All clips are fitted into one frame size. Choose crop to fill to cover the frame, or a blurred background to keep each clip whole.",
      },
      {
        q: "Do the other edits apply to every clip?",
        a: "Trim and crop are set per clip. Speed, text, sound, size and the other edits apply to the whole merged video.",
      },
      { q: "Are my videos uploaded?", a: "No. The clips are joined in your browser and never leave your device." },
    ],
  },
  {
    slug: "resize",
    title: "Resize Video for Instagram, Stories & More — Free",
    description:
      "Change a video's size: 1080×1920 for Reels and Stories, 1080×1350 for posts, 1920×1080, 720p or your own size. Private and done in your browser.",
    h1: "Resize a Video",
    intro:
      "Pick a ready-made size for Instagram Reels, Stories, posts, YouTube or WhatsApp, or type your own width and height. When the shape changes, choose whether to crop to fill the frame or keep the whole picture on a blurred background. Small videos are not blown up unless you ask.",
    tool: "size",
    faqs: [
      {
        q: "What size should a video be for Instagram Reels and Stories?",
        a: "1080×1920 pixels (9:16, portrait). Posts look best at 1080×1350 (4:5) or 1080×1080 (square). Each has a preset here.",
      },
      {
        q: "Can I make a video smaller in pixels to save space?",
        a: "Yes. Choose 1280×720 or 854×480, or set a percentage. Fewer pixels make a smaller file, which helps when sending it in apps.",
      },
      {
        q: "Why did my width or height change by one pixel?",
        a: "Video encoders need even numbers, so an odd width or height is rounded to an even one. You won't see the difference.",
      },
      { q: "Is my video uploaded?", a: "No. Resizing happens in your browser and the video stays on your device." },
    ],
  },
  {
    slug: "crop",
    title: "Crop Video Online — Square, Portrait or Free Crop",
    description:
      "Crop a video to 1:1, 4:5, 9:16, 16:9, 4:3 or any shape by dragging a box over the picture. Free, private and no upload: it runs in your browser.",
    h1: "Crop a Video",
    intro:
      "Drag the crop box over the preview to keep just the part of the picture you want, or lock it to square, portrait 4:5, 9:16 for Stories, or widescreen. It's the quick way to cut away the edges, a passer-by, or the black bars around a screen recording.",
    tool: "crop",
    faqs: [
      {
        q: "How do I crop a video to a square?",
        a: "Open the Crop tool, choose 1:1 and move the box over the part you want. Export, and the whole video is cropped the same way.",
      },
      {
        q: "Can I crop a landscape video to portrait for Reels?",
        a: "Yes. Choose 9:16 and slide the box over the subject. To keep the whole picture instead, use a blurred background in the Size tool.",
      },
      {
        q: "Does cropping lower the quality?",
        a: "Cropping keeps fewer pixels, so the video gets smaller, but what's left stays as sharp as the original.",
      },
      { q: "Is my video uploaded?", a: "No. The crop is done in your browser and the video never leaves your device." },
    ],
  },
  {
    slug: "convert",
    title: "Video Converter — MOV, MKV, AVI & WebM to MP4, Free",
    description:
      "Convert videos to MP4 or WebM in your browser. Works with iPhone MOV, MKV, AVI, WMV, 3GP and more. Free and private: your video is never uploaded.",
    h1: "Convert Any Video to MP4",
    intro:
      "Some videos won't play on every phone, TV or website. Drop yours, whether it's an iPhone MOV, MKV, AVI, WMV, FLV, 3GP or WebM, and save it as an MP4 (H.264 video with AAC sound), the format that plays almost everywhere, or as WebM for the web.",
    tool: "size",
    intent: "convert",
    faqs: [
      {
        q: "Which format should I choose?",
        a: "MP4 for almost everything: phones, WhatsApp, Instagram, TVs and computers. WebM (VP9 video with Opus sound) is a good choice for websites.",
      },
      {
        q: "Can it convert iPhone videos (HEVC .MOV)?",
        a: "Yes. iPhone videos are often HEVC, which some browsers and Windows PCs can't play. Converting them to MP4 with H.264 makes them play everywhere.",
      },
      {
        q: "Why is converting some files slower?",
        a: "Formats the browser can't read itself, like AVI, WMV or FLV, use a backup engine that runs more slowly. It downloads once, and the video still stays on your device.",
      },
      { q: "Is my video uploaded?", a: "No. The conversion runs in your browser and your video never leaves your device." },
    ],
  },
  {
    slug: "mute",
    title: "Mute Video — Remove the Sound from a Video, Free",
    description:
      "Remove the sound from any video in one tap and save it as a silent MP4. Free, private and done in your browser, so your video is never uploaded.",
    h1: "Remove Sound from a Video",
    intro:
      "Background noise, music you can't use, or a private conversation? Turn the sound off and the saved video has no audio track at all. You can still trim, crop and resize it before you save.",
    tool: "sound",
    faqs: [
      {
        q: "How do I remove the audio from a video?",
        a: "Drop the video, open the Sound tool and turn the sound off. Export, and the new video has no sound track.",
      },
      {
        q: "Can I just make it quieter instead?",
        a: `Yes. The same Sound tool sets the volume anywhere from silent to ${MAX_VOLUME_PCT}%, with fade in and fade out.`,
      },
      {
        q: "Does muting make the file smaller?",
        a: "A little: without the sound track there's less to store, and a size target can spend everything on the picture.",
      },
      { q: "Is my video uploaded?", a: "No. Everything happens in your browser and your video stays on your device." },
    ],
  },
  {
    slug: "volume",
    title: "Change Video Volume — Make a Video Louder or Quieter",
    description: `Make a quiet video louder, up to ${MAX_VOLUME_PCT}%, or turn down a loud one, with fade in and fade out. Free and private, in your browser, no upload.`,
    h1: "Change the Volume of a Video",
    intro: `Is the voice too quiet or the music too loud? Set the volume anywhere from silent to ${MAX_VOLUME_PCT}% and listen in the preview. The loudest peaks are kept from crackling, and you can fade the sound in and out together with the picture.`,
    tool: "sound",
    faqs: [
      {
        q: "How much louder can I make a video?",
        a: `Up to ${MAX_VOLUME_PCT}% of the original volume. Quiet recordings also get louder background noise, so listen in the preview first.`,
      },
      {
        q: "Will boosting the volume make it crackle?",
        a: "The tool limits the loudest peaks so the sound doesn't clip, but a recording that is already distorted can't be repaired.",
      },
      {
        q: "Can I fade the sound in and out?",
        a: `Yes. Fades of ${L.minFadeSec} to ${L.maxFadeSec} seconds bring the sound and the picture in from black and out to black together.`,
      },
      { q: "Is my video uploaded?", a: "No. The sound is changed in your browser and the video never leaves your device." },
    ],
  },
  {
    slug: "speed",
    title: "Change Video Speed — Speed Up or Slow Down a Video",
    description: `Speed a video up to ${L.maxSpeed}× or slow it down to ${L.minSpeed}×, and voices keep their natural pitch. Free, private and done in your browser.`,
    h1: "Speed Up or Slow Down a Video",
    intro: `Turn a long clip into a quick time-lapse, or slow a moment down to see it properly. Choose any speed from ${L.minSpeed}× to ${L.maxSpeed}×. The sound keeps its normal pitch, so voices don't turn into chipmunks or growls.`,
    tool: "speed",
    faqs: [
      {
        q: "How fast or slow can a video go?",
        a: `Anywhere from ${L.minSpeed}× to ${L.maxSpeed}×. At 2× a one-minute clip lasts 30 seconds; at 0.5× it lasts two minutes.`,
      },
      {
        q: "Does the voice sound strange when sped up?",
        a: "No. The pitch is kept, so voices sound normal, only faster or slower.",
      },
      {
        q: "Can I change the speed of just one part?",
        a: "The speed applies to the whole saved video. To speed up one part, trim the video to that part first.",
      },
      { q: "Is my video uploaded?", a: "No. The speed change is done in your browser and the video stays on your device." },
    ],
  },
  {
    slug: "reverse",
    title: "Reverse Video — Play a Clip Backwards Online, Free",
    description: `Make a video play backwards, with its sound reversed too or turned off. Works for clips up to ${REVERSE_MAX_MIN} minutes, free, in your browser. No upload.`,
    h1: "Reverse a Video",
    intro: `Water flowing uphill, a jump in reverse, a cake that un-bakes itself: drop a clip and play it backwards. The sound is reversed too, or you can turn it off. Reverse works on up to ${REVERSE_MAX_MIN} minutes of video, so trim a longer one to the part you want first.`,
    tool: "effects",
    faqs: [
      {
        q: "How do I reverse a video?",
        a: "Drop the video, turn on Reverse in the editor's effects, check the preview and export.",
      },
      {
        q: "Is there a length limit?",
        a: `Yes: up to ${REVERSE_MAX_MIN} minutes after trimming. Playing a video backwards is heavy work for a phone, so trim a longer clip first.`,
      },
      {
        q: "Can I reverse a clip and loop it?",
        a: "Yes. Turn on Loop as well, and the reversed clip repeats as many times as you choose.",
      },
      { q: "Is my video uploaded?", a: "No. Reversing happens in your browser and the video never leaves your device." },
    ],
  },
  {
    slug: "loop",
    title: "Loop Video — Repeat a Clip Several Times, Free",
    description: `Repeat a short clip up to ${L.maxLoop} times in one video, ready for Status, Stories or a slideshow. Free and private, in your browser, no upload.`,
    h1: "Loop a Video",
    intro: `A short clip over before anyone notices? Make it play 2 to ${L.maxLoop} times in a row in one file. It works well for Status updates, Stories and background videos that should last longer.`,
    tool: "effects",
    faqs: [
      {
        q: "How many times can a video repeat?",
        a: `From 2 to ${L.maxLoop} plays in one video. The saved file is that many times longer.`,
      },
      {
        q: "Can I make a GIF that loops instead?",
        a: "Yes. A GIF made with Video to GIF loops forever on its own.",
      },
      {
        q: "Will looping make the file much bigger?",
        a: "The file grows with its length. To keep it small, set a target size in MB in the export.",
      },
      { q: "Is my video uploaded?", a: "No. The loop is made in your browser and the video stays on your device." },
    ],
  },
  {
    slug: "rotate",
    title: "Rotate Video — Fix Sideways or Upside-Down Videos",
    description:
      "Turn a sideways or upside-down video the right way in 90° steps, or mirror it. Free and private: it runs in your browser and nothing is uploaded.",
    h1: "Rotate or Flip a Video",
    intro:
      "Filmed with the phone the wrong way round? Turn the video 90° at a time until it's upright, or flip it to mirror a selfie video. The turn is saved into the picture itself, so it shows the right way up in every app and player.",
    tool: "rotate",
    faqs: [
      {
        q: "How do I fix a sideways video?",
        a: "Drop it, open Rotate and turn it until it's upright, then export.",
      },
      {
        q: "Can I mirror a video?",
        a: "Yes. Flip it horizontally to mirror it left to right, like a front-camera selfie, or flip it vertically.",
      },
      {
        q: "Why does my video already look rotated?",
        a: "Phones often store a rotation note instead of turning the picture. The editor reads that note and shows the video the way the phone meant it, and the saved file is upright in every player.",
      },
      { q: "Is my video uploaded?", a: "No. Rotating happens in your browser and the video never leaves your device." },
    ],
  },
  {
    slug: "split",
    title: "Split Video into Parts — For WhatsApp Status & More",
    description:
      "Cut a long video into equal parts, such as Status-length clips, and download them one by one or all together as a ZIP. Free, private, no upload.",
    h1: "Split a Video into Parts",
    intro: `Some apps only take short clips. Choose a part length, such as the WhatsApp Status length, or any number of seconds from ${L.minSplitSec} up, and the video is saved as several parts in order. Download them one at a time or all together as a ZIP.`,
    tool: "trim",
    intent: "split",
    faqs: [
      {
        q: "How long can each part be?",
        a: `You choose: the WhatsApp Status length, or your own number of seconds (at least ${L.minSplitSec}). The last part holds whatever is left.`,
      },
      {
        q: "Can each part fit under a size limit?",
        a: "Yes. If you set a target size in MB, each part is made to fit under it.",
      },
      {
        q: "How do I get all the parts at once?",
        a: "Use Download all to get one ZIP file with every part, named in order.",
      },
      { q: "Is my video uploaded?", a: "No. The parts are made in your browser and the video stays on your device." },
    ],
  },
  {
    slug: "to-gif",
    title: "Video to GIF — Turn a Clip into an Animated GIF",
    description:
      "Make an animated GIF from a video in your browser. Trim the moment, pick the frame rate and width, and get a GIF that loops forever. No upload.",
    h1: "Convert a Video to GIF",
    intro:
      "Trim your clip to the moment you want, then save it as an animated GIF that loops forever. Pick a frame rate and a width; the editor warns you before a GIF gets too large to share easily.",
    tool: "size",
    intent: "gif",
    faqs: [
      {
        q: "How long should a GIF be?",
        a: "Short: a few seconds. GIFs grow quickly with length and size, so trim to the moment, and pick a smaller width if the editor says the GIF will be large.",
      },
      {
        q: "Does the GIF loop?",
        a: "Yes, it loops forever, the way GIFs are meant to.",
      },
      {
        q: "Does a GIF have sound?",
        a: "No, GIFs have no sound. To keep the sound, save an MP4 instead, or save just the sound as an MP3.",
      },
      { q: "Is my video uploaded?", a: "No. The GIF is made in your browser and your video never leaves your device." },
    ],
  },
  {
    slug: "to-mp3",
    title: "Video to MP3 — Extract the Audio from a Video, Free",
    description:
      "Save the sound of a video as an MP3: a song, a voice note or a talk. Trim it first if you like. Free and private, in your browser, with no upload.",
    h1: "Extract Audio from a Video as MP3",
    intro:
      "Want just the sound? Drop the video, trim it to the part you need, and save the audio as an MP3 that plays on any phone, computer or car stereo. The volume and fades you set in the editor are applied too.",
    tool: "sound",
    intent: "mp3",
    faqs: [
      {
        q: "What quality is the MP3?",
        a: "You choose in the export: a smaller file, or better sound for music.",
      },
      {
        q: "Why can't I make an MP3?",
        a: "If the sound is turned off in the editor, turn it back on. A video recorded without sound has nothing to save.",
      },
      {
        q: "Can I cut the audio first?",
        a: "Yes. Trim the video to the part you want, and only that part becomes the MP3.",
      },
      { q: "Is my video uploaded?", a: "No. The audio is extracted in your browser and the video stays on your device." },
    ],
  },
  {
    slug: "text",
    title: "Add Text to Video — Captions & Watermarks, Free",
    description:
      "Put a caption, a title or your logo on a video. Pick the size, colour and position, with an optional box behind the text. Free, private, no upload.",
    h1: "Add Text or a Watermark to a Video",
    intro: `Type a caption of up to ${L.maxTextLength} characters, pick its size and colour, add a box behind it to keep it readable, and place it anywhere on the picture. You can also add your logo as a watermark, with its own size and transparency.`,
    tool: "text",
    faqs: [
      {
        q: "Can I add my logo as a watermark?",
        a: "Yes. Add a PNG or JPG image, then set its size, opacity and position. A PNG with a transparent background looks best.",
      },
      {
        q: "Does the text stay for the whole video?",
        a: "Yes. The text and the watermark show for the whole saved video.",
      },
      {
        q: "Will the text look the same on every phone?",
        a: "Yes. The text is drawn into the picture itself, so it looks the same everywhere and can't be turned off.",
      },
      { q: "Is my video uploaded?", a: "No. The text is added in your browser and your video never leaves your device." },
    ],
  },
  {
    slug: "frame",
    title: "Save a Frame from a Video as a Photo (JPG or PNG)",
    description:
      "Grab the perfect moment from a video and save it as a JPG or PNG photo, or open it in the photo tools to crop and resize. Free, private, no upload.",
    h1: "Save a Frame from a Video",
    intro:
      "Missed the photo but got the video? Move along the timeline to the exact moment, then save that frame as a JPG or PNG. Or send it straight to the photo tools to crop, resize or compress it.",
    tool: "trim",
    intent: "frame",
    faqs: [
      {
        q: "How do I pick the exact frame?",
        a: "Play the video and pause near the moment, then move along the timeline to the frame you want before saving.",
      },
      {
        q: "What size is the saved photo?",
        a: "The same size as the video you would export, with your crop, rotation and other edits applied.",
      },
      {
        q: "Can I edit the photo afterwards?",
        a: "Yes. Choose Edit in photo tools to open it in the resizer, where you can crop, resize, convert or compress it.",
      },
      { q: "Is my video uploaded?", a: "No. The frame is taken in your browser and the video stays on your device." },
    ],
  },
  {
    slug: "mov-to-mp4",
    title: "MOV to MP4 Converter — iPhone Videos, Free & Private",
    description:
      "Convert MOV videos, including iPhone HEVC clips, to MP4 that plays on Android, Windows, WhatsApp and the web. Free, in your browser, no upload.",
    h1: "Convert MOV to MP4",
    intro:
      "iPhones and many cameras save MOV files, often in HEVC, which some phones, Windows PCs and websites can't play. Drop the MOV and save it as an MP4 with H.264 video and AAC sound, which plays almost everywhere. You can trim or compress it at the same time.",
    tool: "size",
    intent: "convert",
    container: "mp4",
    faqs: [
      {
        q: "Why won't my iPhone video play on Android or Windows?",
        a: "iPhones record in HEVC (H.265) by default, which many devices and browsers don't support. MP4 with H.264, which this tool makes, plays almost everywhere.",
      },
      {
        q: "Does converting lose quality?",
        a: "The video is encoded again, so pick the highest quality level to stay close to the original, or a target size if it must be small.",
      },
      {
        q: "Can I convert several MOV files?",
        a: "One at a time: convert a file, download it, then drop the next one. To join them into one video, use Merge.",
      },
      { q: "Is my video uploaded?", a: "No. The conversion runs in your browser and your video never leaves your device." },
    ],
  },
  {
    slug: "webm-to-mp4",
    title: "WebM to MP4 Converter — Free, Private, No Upload",
    description:
      "Turn WebM videos, like screen recordings and web downloads, into MP4 for phones, WhatsApp, Instagram and video editors. Free and in your browser.",
    h1: "Convert WebM to MP4",
    intro:
      "WebM is common for screen recordings and videos saved from the web, but many phones, apps and editors want MP4. Drop the WebM file and save it as an MP4 with H.264 video and AAC sound, ready to share or edit.",
    tool: "size",
    intent: "convert",
    container: "mp4",
    faqs: [
      {
        q: "Why convert WebM to MP4?",
        a: "iPhones, WhatsApp, Instagram and many video editors handle MP4 far better than WebM. MP4 with H.264 is the safest choice for sharing.",
      },
      {
        q: "Is the sound kept?",
        a: "Yes. The sound is converted to AAC, which every MP4 player supports. Turn it off in the Sound tool if you don't want it.",
      },
      {
        q: "Can I make the file smaller at the same time?",
        a: "Yes. Choose a smaller quality level or set a target size in MB before you export.",
      },
      { q: "Is my video uploaded?", a: "No. The conversion happens in your browser and the file stays on your device." },
    ],
  },
  {
    slug: "mkv-to-mp4",
    title: "MKV to MP4 Converter — Play MKV Videos Anywhere",
    description:
      "Convert MKV videos to MP4 so they play on phones, TVs, WhatsApp and the web. Free and private: the conversion runs in your browser, with no upload.",
    h1: "Convert MKV to MP4",
    intro:
      "MKV files often refuse to play on phones, smart TVs and in apps. Drop the MKV and save it as an MP4 with H.264 video and AAC sound. If your browser can't read the file itself, a backup engine takes over, so even unusual MKV files can be converted.",
    tool: "size",
    intent: "convert",
    container: "mp4",
    faqs: [
      {
        q: "Why won't my MKV file play?",
        a: "MKV is a container that can hold many kinds of video and sound. Phones and TVs often don't support it, while MP4 with H.264 plays almost everywhere.",
      },
      {
        q: "Are subtitles kept?",
        a: "No. The picture and the main sound track are converted; subtitle tracks are left out.",
      },
      {
        q: "Why is it slow for some files?",
        a: "If your browser can't read the MKV itself, the backup engine does the work. It downloads once and runs more slowly, but the video still stays on your device.",
      },
      { q: "Is my video uploaded?", a: "No. The video never leaves your device; everything runs in your browser." },
    ],
  },
  {
    slug: "avi-to-mp4",
    title: "AVI to MP4 Converter — Old Camera Videos, Free",
    description:
      "Convert old AVI videos from cameras and PCs to MP4 for phones, WhatsApp and the web. Free and in your browser, so your video is never uploaded.",
    h1: "Convert AVI to MP4",
    intro:
      "AVI is an older format from digital cameras and PCs that modern phones and websites often won't play. Drop the AVI and save it as an MP4 with H.264 video and AAC sound. You can also trim, rotate or shrink it on the way.",
    tool: "size",
    intent: "convert",
    container: "mp4",
    faqs: [
      {
        q: "Why won't my AVI file play on my phone?",
        a: "AVI files often use old codecs that phones and browsers no longer support. MP4 with H.264 is what they expect.",
      },
      {
        q: "Why does converting AVI take longer?",
        a: "Browsers can't read AVI themselves, so the backup engine is used. It downloads once and is slower than the normal engine, especially on phones.",
      },
      {
        q: "Can I make the video smaller too?",
        a: "Yes. Old AVI files are often huge; choose a smaller quality level or set a target size in MB and the MP4 will fit.",
      },
      { q: "Is my video uploaded?", a: "No. The conversion happens in your browser and your video stays on your device." },
    ],
  },
  {
    slug: "mp4-to-webm",
    title: "MP4 to WebM Converter — VP9 Video for the Web",
    description:
      "Convert MP4 videos to WebM (VP9 video, Opus sound) for websites and web apps. Free and private: the conversion runs in your browser, no upload.",
    h1: "Convert MP4 to WebM",
    intro:
      "WebM is an open video format made for the web, with VP9 video and Opus sound. Drop an MP4 and save it as WebM for your website, a web app or anywhere WebM is asked for. You can trim, crop and resize it at the same time.",
    tool: "size",
    intent: "convert",
    container: "webm",
    faqs: [
      {
        q: "When should I use WebM instead of MP4?",
        a: "Use WebM for websites and web apps, or when a site asks for it. For phones, WhatsApp and Instagram, MP4 is the safer choice.",
      },
      {
        q: "Why is WebM slower on some devices?",
        a: "Some browsers, Safari especially, can't make VP9 video quickly. Then the editor offers MP4 instead, or the backup engine, which is slower but works.",
      },
      {
        q: "Does WebM keep the sound?",
        a: "Yes. The sound is saved as Opus, the audio format WebM uses.",
      },
      { q: "Is my video uploaded?", a: "No. The conversion runs in your browser and your video never leaves your device." },
    ],
  },
];
