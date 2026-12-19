/**
 * Can this browser decode the MP4 an output is made from? Every output (GIF, MP3, a still frame) first
 * exports the edits to an H.264 + AAC MP4, then decodes it with WebCodecs. The backup engine can make
 * that MP4 without WebCodecs, so without this check a browser that can't decode it would fail only
 * after the whole export. Checked before any probe or export, so it fails at once instead.
 */

/** The intermediate's picture: H.264 (as both engines make it), at a common size. */
export const INTERMEDIATE_VIDEO_CONFIG: VideoDecoderConfig = { codec: "avc1.42001f", codedWidth: 1280, codedHeight: 720 };
/** The intermediate's sound: AAC-LC, 48 kHz stereo. */
export const INTERMEDIATE_AUDIO_CONFIG: AudioDecoderConfig = { codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2 };

/** Which half of the intermediate an output reads: its picture (GIF, frame) or its sound (MP3). */
export type DecodeKind = "video" | "audio";

/**
 * True when WebCodecs here can decode the intermediate's picture or sound. Never rejects: a missing
 * decoder, a check that fails, or no clear yes all count as no.
 */
export async function canDecodeIntermediate(kind: DecodeKind): Promise<boolean> {
  try {
    if (kind === "video") {
      if (typeof VideoDecoder !== "function") return false;
      return (await VideoDecoder.isConfigSupported(INTERMEDIATE_VIDEO_CONFIG)).supported === true;
    }
    if (typeof AudioDecoder !== "function") return false;
    return (await AudioDecoder.isConfigSupported(INTERMEDIATE_AUDIO_CONFIG)).supported === true;
  } catch {
    return false;
  }
}
