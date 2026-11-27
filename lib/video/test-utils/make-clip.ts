import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality } from "mediabunny";
import type { Rotation } from "@/lib/video/geometry";

export interface TestClipOptions {
  seconds: number;
  /** Coded size. With `rotation` 90/270 the display size is swapped. */
  width: number;
  height: number;
  audio: boolean;
  rotation?: Rotation;
  /** Mark the track mirrored (applied after `rotation`), like a selfie camera's file. */
  flip?: boolean;
  /** Random noise frames — hard to compress, so encoders actually use the bitrate they're given. */
  noise?: boolean;
  /** First video timestamp in seconds (camera / broadcast files often don't start at 0). Video-only clips. */
  startAt?: number;
  /**
   * What each frame shows (ignored with `noise`). `moving`: a shifting colour with a white bar.
   * `quadrants`: red top-left, green top-right, blue bottom-left, white bottom-right, in coded pixels.
   * `halves`: red for the first half of the clip, blue for the second.
   */
  pattern?: "moving" | "quadrants" | "solid-red" | "halves";
  /** Frames per second (default 30). */
  fps?: number;
  /** Seconds between key frames (Mediabunny's default when unset). */
  keyFrameIntervalSec?: number;
  /** Frequency of the audio sine tone (default 440). */
  toneHz?: number;
  /** Tones in time order, each playing until `untilSec` (the last one to the end). Overrides `toneHz`. */
  tones?: { hz: number; untilSec: number }[];
  /** Audio sample rate (default 48000). */
  audioSampleRate?: number;
  /** Audio channels (default 2). */
  audioChannels?: 1 | 2;
}

const DEFAULT_FPS = 30;
const SAMPLE_RATE = 48_000;
const TONE_LEVEL = 0.3;

/** The tone's samples from absolute sample `offset`; with `tones`, the phase runs on across each change. */
function toneWriter(o: TestClipOptions, rate: number): (out: Float32Array, offset: number) => void {
  const tones = o.tones;
  if (!tones?.length) {
    const hz = o.toneHz ?? 440;
    return (out, offset) => {
      for (let s = 0; s < out.length; s++) out[s] = TONE_LEVEL * Math.sin((2 * Math.PI * hz * (offset + s)) / rate);
    };
  }
  let phase = 0;
  return (out, offset) => {
    for (let s = 0; s < out.length; s++) {
      const t = (offset + s) / rate;
      const hz = (tones.find((tone) => t < tone.untilSec) ?? tones[tones.length - 1]).hz;
      out[s] = TONE_LEVEL * Math.sin(phase);
      phase = (phase + (2 * Math.PI * hz) / rate) % (2 * Math.PI);
    }
  };
}

function drawPattern(ctx: OffscreenCanvasRenderingContext2D, o: TestClipOptions, frame: number, totalFrames: number): void {
  const { width: w, height: h } = o;
  switch (o.pattern ?? "moving") {
    case "quadrants": {
      const fill = (color: string, x: number, y: number) => {
        ctx.fillStyle = color;
        ctx.fillRect(x, y, w / 2, h / 2);
      };
      fill("#f00", 0, 0);
      fill("#0f0", w / 2, 0);
      fill("#00f", 0, h / 2);
      fill("#fff", w / 2, h / 2);
      return;
    }
    case "solid-red":
      ctx.fillStyle = "#f00";
      ctx.fillRect(0, 0, w, h);
      return;
    case "halves":
      ctx.fillStyle = frame < totalFrames / 2 ? "#f00" : "#00f";
      ctx.fillRect(0, 0, w, h);
      return;
    case "moving":
      ctx.fillStyle = `hsl(${(frame * 12) % 360} 70% 50%)`;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#fff";
      ctx.fillRect((frame * 8) % w, h / 4, w / 8, h / 2);
  }
}

/** Synthesize an H.264 (+ AAC) MP4 in the browser. Test-only. */
export async function makeTestClip(o: TestClipOptions): Promise<File> {
  const fps = o.fps ?? DEFAULT_FPS;
  const rate = o.audioSampleRate ?? SAMPLE_RATE;
  const channels = o.audioChannels ?? 2;
  const writeTone = toneWriter(o, rate);
  const canvas = new OffscreenCanvas(o.width, o.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D context");

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const video = new CanvasSource(canvas, {
    codec: "avc",
    quality: new Quality({ bitrate: 2_000_000 }),
    ...(o.keyFrameIntervalSec !== undefined ? { keyFrameInterval: o.keyFrameIntervalSec } : {}),
  });
  output.addVideoTrack(video, { frameRate: fps, rotation: o.rotation ?? 0, ...(o.flip ? { flip: true } : {}) });
  const audio = o.audio ? new AudioBufferSource({ codec: "aac", quality: new Quality({ bitrate: 128_000 }) }) : null;
  if (audio) output.addAudioTrack(audio);
  await output.start();

  const noise = o.noise ? ctx.createImageData(o.width, o.height) : null;
  let seed = 0x9e3779b9;
  const totalFrames = Math.round(o.seconds * fps);

  // Interleave one second of video with one second of audio so the muxer never waits on a track.
  for (let second = 0; second * fps < totalFrames; second++) {
    const end = Math.min(totalFrames, (second + 1) * fps);
    for (let i = second * fps; i < end; i++) {
      if (noise) {
        const px = new Uint32Array(noise.data.buffer);
        for (let p = 0; p < px.length; p++) {
          seed ^= seed << 13;
          seed ^= seed >>> 17;
          seed ^= seed << 5;
          px[p] = seed | 0xff000000;
        }
        ctx.putImageData(noise, 0, 0);
      } else {
        drawPattern(ctx, o, i, totalFrames);
      }
      await video.add((o.startAt ?? 0) + i / fps, 1 / fps);
    }
    if (audio) {
      const length = Math.round(((end - second * fps) / fps) * rate);
      const buffer = new AudioBuffer({ length, numberOfChannels: channels, sampleRate: rate });
      const tone = new Float32Array(length);
      writeTone(tone, second * rate);
      for (let ch = 0; ch < channels; ch++) buffer.copyToChannel(tone, ch);
      await audio.add(buffer);
    }
  }

  await output.finalize();
  const bytes = output.target.buffer;
  if (!bytes) throw new Error("Test clip produced no data");
  return new File([bytes], "clip.mp4", { type: "video/mp4" });
}
