import { describe, expect, test } from "vitest";
import {
  EngineUnsupportedError,
  ExportCanceledError,
  InvalidEditError,
  InvalidSizeError,
  InvalidTrimError,
  NoEngineError,
  OutputUnsupportedError,
  ReverseTooLongError,
  TargetNotReachedError,
  TargetTooSmallError,
} from "@/lib/video/errors";
import { MAX_TARGET_ATTEMPTS } from "@/lib/video/bitrate";
import { checkFastEngine, type DeviceEncoders } from "@/lib/video/engines/webcodecs";
import type { TimelineJob, VideoInfo } from "@/lib/video/engines/types";
import {
  customSizeError,
  describeExportError,
  describeStudioStatus,
  exportProgress,
  fallbackReasonText,
  timeLeft,
} from "@/lib/video/messages";
import { MB } from "@/lib/video/recipe";

const INFO: VideoInfo = {
  durationSec: 6,
  startSec: 0,
  width: 1920,
  height: 1080,
  rotation: 0,
  videoCodec: "avc1",
  audioCodec: "mp4a",
  hasAudio: true,
  readableByMediabunny: true,
};

describe("exportProgress", () => {
  test("never reaches 100% while the export runs", () => {
    expect(exportProgress(1, 1, false).percent).toBe(99);
    expect(exportProgress(0.999, 1, false).percent).toBe(99);
    expect(exportProgress(0.4, 1, false).percent).toBe(40);
    expect(exportProgress(-1, 1, false).percent).toBe(0);
    expect(exportProgress(Number.NaN, 1, false).percent).toBe(0);
  });
  test("a target size names the pass; later passes say why", () => {
    expect(MAX_TARGET_ATTEMPTS).toBe(4);
    expect(exportProgress(0.5, 1, true).pass).toBe("Pass 1 of up to 4");
    expect(exportProgress(0.5, 2, true).pass).toBe("Pass 2 of up to 4 — adjusting size");
    expect(exportProgress(0.5, 4, true).pass).toBe("Pass 4 of up to 4 — adjusting size");
  });
  test("no pass line for one-pass exports or before encoding starts", () => {
    expect(exportProgress(0.5, 1, false).pass).toBeNull();
    expect(exportProgress(0, 0, true).pass).toBeNull();
  });
});

describe("timeLeft", () => {
  test("from this pass's elapsed time and progress, rounded up", () => {
    expect(timeLeft(0.5, 10_000, false)).toBe("About 10 s left");
    expect(timeLeft(0.25, 4_000, false)).toBe("About 12 s left");
    expect(timeLeft(0.2, 3_100, false)).toBe("About 13 s left");
  });
  test("a minute or more is said in whole minutes, rounded up", () => {
    expect(timeLeft(0.1, 6_000, false)).toBe("About 54 s left");
    expect(timeLeft(0.1, 7_000, false)).toBe("About 2 min left");
    expect(timeLeft(0.05, 60_000, false)).toBe("About 19 min left");
  });
  test("a target size says it is for this pass, since more passes may follow", () => {
    expect(timeLeft(0.5, 10_000, true)).toBe("About 10 s left in this pass");
  });
  test("no wild first guess: nothing before 5% or before 2 s into the pass", () => {
    expect(timeLeft(0.049, 60_000, false)).toBeNull();
    expect(timeLeft(0.5, 1_999, false)).toBeNull();
    expect(timeLeft(0, 10_000, false)).toBeNull();
  });
  test("never zero or negative while running; nothing for nonsense", () => {
    expect(timeLeft(0.9999, 10_000, false)).toBe("About 1 s left");
    expect(timeLeft(1, 10_000, false)).toBeNull();
    expect(timeLeft(1.2, 10_000, false)).toBeNull();
    expect(timeLeft(Number.NaN, 10_000, false)).toBeNull();
    expect(timeLeft(0.5, Number.NaN, false)).toBeNull();
  });
});

describe("describeExportError", () => {
  test("target too small gives a size hint", () => {
    expect(describeExportError(new TargetTooSmallError(16_486_957), 2 * MB)).toEqual({
      message: "That size is too small for a video this long.",
      hint: "Try at least 16.5 MB, or trim it shorter.",
    });
  });
  test("trim, size and target-not-reached", () => {
    expect(describeExportError(new InvalidTrimError(), null)).toEqual({
      message: "The trimmed part is too short — keep at least 0.1 seconds.",
    });
    expect(describeExportError(new InvalidSizeError(), null)).toEqual({
      message: "That output size is too small. Use at least 16 × 16 pixels.",
    });
    expect(describeExportError(new TargetNotReachedError(), 20 * MB)).toEqual({
      message: "Couldn't get the video under 20 MB.",
      hint: "Try a lower resolution or a bigger target.",
    });
    expect(describeExportError(new TargetNotReachedError(), 2.5 * MB)?.message).toBe("Couldn't get the video under 2.5 MB.");
  });
  test("cancel is silent, others are generic", () => {
    expect(describeExportError(new ExportCanceledError(), null)).toBeNull();
    expect(describeExportError(new Error("boom"), null)).toEqual({ message: "Something went wrong: boom" });
    expect(describeExportError("x", null)).toEqual({ message: "Something went wrong." });
  });

  test("an edit no engine can make speaks in its own words", () => {
    // Every one is written for the user: no "Something went wrong:" in front, and no hint to repeat it.
    for (const text of [
      "The watermark image can't be read. Use a PNG or JPG file.",
      "The fades are longer than the video.",
      "Speed must be between 0.25× and 4×.",
      "You can join up to 5 clips.",
    ]) {
      expect(describeExportError(new InvalidEditError(text), null)).toEqual({ message: text });
    }
  });

  test("an output this browser can't make (GIF, MP3, Save frame) says so in its own words", () => {
    for (const text of [
      "This browser can't make GIFs. Try Chrome, Edge or Safari.",
      "This browser can't make MP3s. Try Chrome, Edge or Safari.",
      "This browser can't make an MP3 of this sound.",
      "This browser can't save frames as photos. Try Chrome, Edge or Safari.",
    ]) {
      expect(describeExportError(new OutputUnsupportedError(text), null)).toEqual({ message: text });
    }
    // An engine's own refusal isn't written for the user, so it never reads as one.
    expect(describeExportError(new EngineUnsupportedError("No video track found."), null)).toEqual({
      message: "Something went wrong: No video track found.",
    });
  });

  test("when neither engine can, it says what the backup needs and why the fast engine can't", () => {
    const PIECES = "The backup engine can join up to 12 pieces. Use fewer clips or loops.";
    const REVERSE = "This reverse is too long for the backup engine at this size.";
    expect(describeExportError(new NoEngineError("The fast engine can't read clip 2.", PIECES), null)).toEqual({
      message: PIECES,
      hint: "The fast engine can't make it either (it can't read clip 2).",
    });
    // An engine's own error text is never shown.
    expect(describeExportError(new NoEngineError("VideoEncoder: codec reclaimed", PIECES), null)).toEqual({
      message: PIECES,
      hint: "The fast engine can't make it either (it ran into a problem with this video).",
    });
    // WebM the fast engine can't make, but MP4 it can.
    expect(describeExportError(new NoEngineError("This browser can't encode Opus audio for WebM.", REVERSE, true), null)).toEqual({
      message: REVERSE,
      hint: "The fast engine can't make it either (it can't encode WebM sound). Choose MP4 and the fast engine can.",
    });
  });

  test("a reverse that's too long says the limit and how to get under it", () => {
    expect(describeExportError(new ReverseTooLongError(180), null)).toEqual({
      message: "Reverse works on up to 180 seconds of video.",
      hint: "Trim the clip shorter, or turn Reverse off.",
    });
    expect(describeExportError(new ReverseTooLongError(60), 5_000_000)?.message).toBe("Reverse works on up to 60 seconds of video.");
  });
});

describe("describeStudioStatus", () => {
  test("plain words for the editor: no codec list, no engine error text", () => {
    expect(describeStudioStatus({ phase: "probed", info: INFO })).toBe("Checked the video");
    expect(describeStudioStatus({ phase: "probe-fallback", reason: "Fast engine can't read this file: Unsupported" })).toBe(
      "Reading the video with the backup engine…"
    );
    expect(
      describeStudioStatus({ phase: "fallback", reason: "EncodingError: Encoder failure (0x80004005)", estimatedSec: 60 })
    ).toBe("Switching to the backup engine…");
    expect(
      describeStudioStatus({ phase: "smaller", width: 1280, height: 720, reason: "This browser can't encode H.264 at 3840×2160." })
    ).toBe("Lowered to 1280×720 so this device can encode it");
  });
  test("says what is running: reading, the engine download, encoding, the part being made", () => {
    expect(describeStudioStatus({ phase: "probing" })).toBe("Reading the video…");
    expect(describeStudioStatus({ phase: "loading-engine", engine: "ffmpeg", loadedBytes: 4 * MB, totalBytes: 32 * MB })).toBe(
      "Downloading the video engine… 4.0 of 32.0 MB"
    );
    expect(describeStudioStatus({ phase: "loading-engine", engine: "ffmpeg", loadedBytes: 4 * MB, totalBytes: null })).toBe(
      "Downloading the video engine… 4.0 of ~32 MB"
    );
    expect(describeStudioStatus({ phase: "encoding", engine: "webcodecs", attempt: 2 })).toBe("Encoding with the fast engine — pass 2");
    expect(describeStudioStatus({ phase: "encoding", engine: "ffmpeg", attempt: 1 })).toBe("Encoding with the backup engine — pass 1");
    expect(describeStudioStatus({ phase: "part", index: 2, count: 3 })).toBe("Part 2 of 3");
  });
});

describe("fallbackReasonText", () => {
  const plan = { width: 3840, height: 2160, videoBps: 8_000_000, audioBps: 128_000, steppedDown: false };
  const encoders = (over: Partial<DeviceEncoders> = {}): DeviceEncoders => ({
    hasVideoEncoder: () => true,
    canEncodeVideo: async () => true,
    canEncodeAudio: async () => true,
    ...over,
  });
  const reasonOf = async (info: VideoInfo, container: "mp4" | "webm", e: DeviceEncoders, timeline: TimelineJob | null = null) => {
    const check = await checkFastEngine(info, plan, container, e, timeline);
    if (check.ok) throw new Error("expected the fast engine to refuse");
    return check.reason;
  };

  test("the fast engine's own refusals become short phrases for the dialog's brackets", async () => {
    expect(fallbackReasonText(await reasonOf(INFO, "mp4", encoders({ hasVideoEncoder: () => false })))).toBe(
      "it has no built-in video encoder"
    );
    expect(fallbackReasonText(await reasonOf({ ...INFO, readableByMediabunny: false }, "mp4", encoders()))).toBe(
      "it can't read this file type"
    );
    expect(fallbackReasonText(await reasonOf(INFO, "webm", encoders({ canEncodeAudio: async () => false })))).toBe(
      "it can't encode WebM sound"
    );
    expect(fallbackReasonText(await reasonOf(INFO, "mp4", encoders({ canEncodeVideo: async () => false })))).toBe(
      "it can't encode H.264 at 3840×2160"
    );
    const merge: TimelineJob = {
      clips: [
        { file: new File([], "a.mp4"), info: INFO, crop: null, fit: null },
        { file: new File([], "b.avi"), info: { ...INFO, readableByMediabunny: false }, crop: null, fit: null },
      ],
      segments: [],
      totalSec: 12,
      window: { start: 0, end: 12 },
      volume: 1,
      fadeInSec: 0,
      fadeOutSec: 0,
      text: null,
      watermark: null,
    };
    expect(fallbackReasonText(await reasonOf(INFO, "mp4", encoders(), merge))).toBe("it can't read clip 2");
  });

  test("an engine's error text never reaches the dialog", () => {
    for (const raw of [
      "The fast engine can't process this file (video: undecodable_source_codec).",
      "EncodingError: Encoder failure (0x80004005)",
      "The fast engine produced no data.",
      "",
    ]) {
      expect(fallbackReasonText(raw)).toBe("it ran into a problem with this video");
    }
  });
});

describe("customSizeError", () => {
  test("null when both typed sides can be used", () => {
    expect(customSizeError("1920", "1080")).toBeNull();
    expect(customSizeError("4096", "16")).toBeNull();
  });
  test("too big: a clear message with the 4096 px limit", () => {
    expect(customSizeError("5000", "1080")).toBe("That output size is too big. Use at most 4096 × 4096 pixels.");
    expect(customSizeError("1080", "8192")).toBe("That output size is too big. Use at most 4096 × 4096 pixels.");
  });
  test("too small (or not a number) says so, also when the other side is too big", () => {
    const small = "That output size is too small. Use at least 16 × 16 pixels.";
    expect(customSizeError("0", "100")).toBe(small);
    expect(customSizeError("", "100")).toBe(small);
    expect(customSizeError("10", "5000")).toBe(small);
  });
});
