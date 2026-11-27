import { ALL_FORMATS, AudioSampleSink, BlobSource, Input } from "mediabunny";

/** What `analyzeAudio` measures. */
export interface AudioAnalysis {
  /** End of the track's last decoded sample, in seconds (the whole track, whatever the range). */
  durationSec: number;
  sampleRate: number;
  channels: number;
  /** Largest absolute sample value in the range, over all channels. */
  peak: number;
  /** Root mean square of the range, over all channels. */
  rms: number;
  /** Strongest frequency of the channel mix in the range, in hertz (0 when the range is too short). */
  dominantHz: number;
  /**
   * Share (0..1) of the range's power within ±12 Hz of `dominantHz`: near 1 for a clean tone, lower when
   * it is broken up by clicks, gaps or blocks played the wrong way round.
   */
  purity: number;
}

/** Part of the track to measure, in file seconds: `[fromSec, toSec)`. Defaults to all of it from 0 s. */
export interface AudioRange {
  fromSec?: number;
  toSec?: number;
}

const MAX_FFT = 16_384;
const MIN_FFT = 1_024;
const PURITY_HZ = 12;

/** In-place radix-2 FFT; the length must be a power of two. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const br = re[i + k + half] * wr - im[i + k + half] * wi;
        const bi = re[i + k + half] * wi + im[i + k + half] * wr;
        re[i + k + half] = re[i + k] - br;
        im[i + k + half] = im[i + k] - bi;
        re[i + k] += br;
        im[i + k] += bi;
      }
    }
  }
}

/** The peak of the averaged Hann-windowed power spectrum, refined between bins, and the share of power around it. */
function spectrumPeak(x: Float32Array, rate: number): { hz: number; purity: number } {
  let size = MAX_FFT;
  while (size > x.length && size > MIN_FFT) size >>= 1;
  if (x.length < size) return { hz: 0, purity: 0 };
  const power = new Float64Array(size / 2);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let start = 0; start + size <= x.length; start += size / 2) {
    for (let i = 0; i < size; i++) {
      re[i] = x[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < size / 2; k++) power[k] += re[k] * re[k] + im[k] * im[k];
  }
  let best = 1;
  for (let k = 2; k < size / 2 - 1; k++) if (power[k] > power[best]) best = k;
  const [a, b, c] = [power[best - 1], power[best], power[best + 1]].map((p) => Math.log(p + 1e-20));
  const denom = a - 2 * b + c;
  const shift = denom === 0 ? 0 : (0.5 * (a - c)) / denom;
  const reach = Math.ceil((PURITY_HZ * size) / rate);
  let near = 0;
  let total = 0;
  for (let k = 1; k < size / 2; k++) {
    total += power[k];
    if (Math.abs(k - best) <= reach) near += power[k];
  }
  return { hz: ((best + shift) * rate) / size, purity: total > 0 ? near / total : 0 };
}

/** Decodes a file's audio track with Mediabunny's `AudioSampleSink` and measures it. Test-only. */
export async function analyzeAudio(blob: Blob, range: AudioRange = {}): Promise<AudioAnalysis> {
  const from = Math.max(0, range.fromSec ?? 0);
  const to = range.toSec ?? Infinity;
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error("No audio track");
    let durationSec = 0;
    let sampleRate = 0;
    let channels = 0;
    let peak = 0;
    let sumSq = 0;
    let count = 0;
    const mix: Float32Array[] = [];
    for await (const sample of new AudioSampleSink(track).samples()) {
      try {
        const n = sample.numberOfFrames;
        const rate = sample.sampleRate;
        sampleRate ||= rate;
        channels ||= sample.numberOfChannels;
        durationSec = Math.max(durationSec, sample.timestamp + n / rate);
        // The frames whose time lies in the range.
        const i0 = Math.min(n, Math.max(0, Math.ceil((from - sample.timestamp) * rate - 1e-6)));
        const i1 = Math.min(n, Math.max(0, Math.ceil((to - sample.timestamp) * rate - 1e-6)));
        if (i1 <= i0) continue;
        const planes = Array.from({ length: sample.numberOfChannels }, (_, c) => {
          const plane = new Float32Array(n);
          sample.copyTo(plane, { planeIndex: c, format: "f32-planar" });
          return plane;
        });
        const m = new Float32Array(i1 - i0);
        for (let i = i0; i < i1; i++) {
          let sum = 0;
          for (const plane of planes) {
            const v = plane[i];
            peak = Math.max(peak, Math.abs(v));
            sumSq += v * v;
            sum += v;
          }
          m[i - i0] = sum / planes.length;
        }
        count += (i1 - i0) * planes.length;
        mix.push(m);
      } finally {
        sample.close();
      }
    }
    const all = new Float32Array(mix.reduce((n, m) => n + m.length, 0));
    let at = 0;
    for (const m of mix) {
      all.set(m, at);
      at += m.length;
    }
    const { hz, purity } = spectrumPeak(all, sampleRate);
    return {
      durationSec,
      sampleRate,
      channels,
      peak,
      rms: count > 0 ? Math.sqrt(sumSq / count) : 0,
      dominantHz: hz,
      purity,
    };
  } finally {
    input.dispose();
  }
}
