/** What the fast engines (the Conversion path and the composer) encode into, and what this device can encode. Browser-only. */
import { canEncodeAudio, canEncodeVideo, Mp4OutputFormat, Quality, WebMOutputFormat } from "mediabunny";
import type { EncodePlan } from "@/lib/video/bitrate";
import type { Container } from "@/lib/video/recipe";

export type BitrateMode = "constant" | "variable";

/** What each output container holds. */
export const FORMATS = {
  mp4: { video: "avc", audio: "aac", videoName: "H.264", mimeType: "video/mp4" },
  webm: { video: "vp9", audio: "opus", videoName: "VP9", mimeType: "video/webm" },
} as const;

export function outputFormat(container: Container): Mp4OutputFormat | WebMOutputFormat {
  return container === "webm" ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: "in-memory" });
}

let aacReady: Promise<void> | null = null;

/** Some browsers (older iOS Safari) can't encode AAC natively; load the free software encoder only then. */
export function ensureAacEncoder(): Promise<void> {
  aacReady ??= (async () => {
    if (!(await canEncodeAudio("aac"))) {
      const { registerAacEncoder } = await import("@mediabunny/aac-encoder");
      registerAacEncoder();
    }
  })();
  return aacReady;
}

/** What the device can encode. Injectable so the precheck's rules can be tested outside a browser. */
export interface DeviceEncoders {
  hasVideoEncoder(): boolean;
  canEncodeVideo(codec: "avc" | "vp9", plan: EncodePlan, mode: BitrateMode): Promise<boolean>;
  canEncodeAudio(codec: "aac" | "opus", plan: EncodePlan): Promise<boolean>;
}

/** This browser's encoders. */
export const deviceEncoders: DeviceEncoders = {
  hasVideoEncoder: () => typeof VideoEncoder !== "undefined",
  canEncodeVideo: (codec, plan, bitrateMode) =>
    canEncodeVideo(codec, {
      width: plan.width,
      height: plan.height,
      quality: new Quality({ bitrate: plan.videoBps, bitrateMode }),
    }),
  canEncodeAudio: (codec, plan) =>
    canEncodeAudio(codec, { numberOfChannels: 2, sampleRate: 48_000, quality: new Quality({ bitrate: plan.audioBps }) }),
};

/**
 * The bitrate mode to encode `plan` with. Constant tracks targets most closely, but not every device
 * encoder offers it, so variable is the fallback. Null when the device can't encode this size either way.
 */
export async function videoBitrateMode(
  codec: "avc" | "vp9",
  plan: EncodePlan,
  encoders: DeviceEncoders = deviceEncoders
): Promise<BitrateMode | null> {
  if (await encoders.canEncodeVideo(codec, plan, "constant")) return "constant";
  if (await encoders.canEncodeVideo(codec, plan, "variable")) return "variable";
  return null;
}
