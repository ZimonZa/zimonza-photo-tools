import { describe, expect, test } from "vitest";
import {
  OUTPUT_RATE,
  Resampler,
  TimeStretcher,
  applyFade,
  applyVolume,
  reversePlanes,
  toStereo,
} from "@/lib/video/audio-dsp";

/** A sine wave of `hz` for `sec` seconds, amplitude `amp`. */
function sine(hz: number, sec: number, rate: number, amp = 0.5): Float32Array {
  const out = new Float32Array(Math.round(sec * rate));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate);
  return out;
}

/** Dominant frequency by counting upward zero crossings. */
function dominantHz(plane: Float32Array, rate: number): number {
  let crossings = 0;
  for (let i = 1; i < plane.length; i++) if (plane[i - 1] < 0 && plane[i] >= 0) crossings++;
  return crossings / (plane.length / rate);
}

function concat(chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

describe("Resampler", () => {
  test("resampling 44.1 kHz to 48 kHz keeps pitch and length", () => {
    const r = new Resampler(44_100, 48_000, 1);
    const out = concat([...r.push([sine(440, 1, 44_100)]), ...r.flush()]);
    expect(Math.abs(out.length - 48_000)).toBeLessThanOrEqual(2);
    expect(Math.abs(dominantHz(out, 48_000) - 440) / 440).toBeLessThan(0.01);
  });

  test("resampler is seamless across pushes", () => {
    const src = sine(440, 1, 44_100);
    const whole = new Resampler(44_100, 48_000, 1);
    const a = concat([whole.push([src])[0], whole.flush()[0]]);
    const pieces = new Resampler(44_100, 48_000, 1);
    const chunks: Float32Array[] = [];
    const size = Math.ceil(src.length / 10);
    for (let i = 0; i < src.length; i += size) chunks.push(pieces.push([src.subarray(i, i + size)])[0]);
    chunks.push(pieces.flush()[0]);
    const b = concat(chunks);
    expect(b.length).toBe(a.length);
    let max = 0;
    for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]));
    expect(max).toBeLessThan(1e-3);
  });

  test("same rate passes through and keeps every channel", () => {
    const r = new Resampler(48_000, 48_000, 2);
    const l = sine(100, 0.1, 48_000);
    const out = r.push([l, l.map((x) => -x)]);
    expect(Array.from(out[0])).toEqual(Array.from(l));
    expect(out[1][5]).toBeCloseTo(-l[5], 6);
  });
});

describe("TimeStretcher", () => {
  test.each([0.5, 2, 0.25, 4])("stretch %s× keeps 440 Hz and scales length", (speed) => {
    const src = sine(440, 2, OUTPUT_RATE);
    const t = new TimeStretcher(speed, 2);
    const out = concat([t.push([src, src])[0], t.flush()[0]]);
    const expected = src.length / speed;
    expect(Math.abs(out.length - expected) / expected).toBeLessThan(0.01);
    expect(Math.abs(dominantHz(out, OUTPUT_RATE) - 440) / 440).toBeLessThan(0.02);
  });

  test("stretch 1× is a pass-through", () => {
    const src = sine(440, 0.5, OUTPUT_RATE);
    const t = new TimeStretcher(1, 1);
    const out = concat([t.push([src])[0], t.flush()[0]]);
    expect(Array.from(out)).toEqual(Array.from(src));
  });

  test("streaming in pieces matches one push", () => {
    const src = sine(300, 1.5, OUTPUT_RATE);
    const whole = new TimeStretcher(1.5, 1);
    const a = concat([whole.push([src])[0], whole.flush()[0]]);
    const parts = new TimeStretcher(1.5, 1);
    const chunks: Float32Array[] = [];
    for (let i = 0; i < src.length; i += 1500) chunks.push(parts.push([src.subarray(i, i + 1500)])[0]);
    chunks.push(parts.flush()[0]);
    const b = concat(chunks);
    expect(b.length).toBe(a.length);
    let max = 0;
    for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]));
    expect(max).toBeLessThan(1e-4);
  });

  test("a 60 s stereo stretch is fast enough", () => {
    const src = sine(220, 60, OUTPUT_RATE);
    const t = new TimeStretcher(1.5, 2);
    const started = performance.now();
    t.push([src, src]);
    t.flush();
    expect(performance.now() - started).toBeLessThan(15_000);
  });
});

function rms(a: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return Math.sqrt(s / a.length);
}

describe("TimeStretcher tail", () => {
  test.each([0.25, 0.5, 0.9, 2])("%s× keeps the end of the segment audible", (speed) => {
    const src = sine(440, 3, OUTPUT_RATE);
    const t = new TimeStretcher(speed, 1);
    const chunks: Float32Array[] = [];
    for (let i = 0; i < src.length; i += 4096) chunks.push(t.push([src.subarray(i, i + 4096)])[0]);
    chunks.push(t.flush()[0]);
    const out = concat(chunks);
    const steady = rms(out.subarray(Math.floor(out.length / 2), Math.floor(out.length / 2) + 4096));
    expect(rms(out.subarray(out.length - 1024))).toBeGreaterThanOrEqual(0.8 * steady);
  });
});

describe("deterministic lengths", () => {
  function odd(src: Float32Array, make: () => { push(p: Float32Array[]): Float32Array[]; flush(): Float32Array[] }) {
    const x = make();
    const chunks: Float32Array[] = [];
    for (let i = 0; i < src.length; i += 7) {
      chunks.push(x.push([src.subarray(i, i + 7)])[0]);
      chunks.push(x.push([new Float32Array(0)])[0]);
    }
    chunks.push(x.flush()[0]);
    return concat(chunks);
  }
  test("Resampler length does not depend on chunking", () => {
    const src = sine(440, 0.5, 44_100);
    const whole = new Resampler(44_100, 48_000, 1);
    const a = concat([whole.push([src])[0], whole.flush()[0]]);
    const b = odd(src, () => new Resampler(44_100, 48_000, 1));
    expect(b.length).toBe(a.length);
    expect(a.length).toBe(Math.round((src.length * 48_000) / 44_100));
  });
  test("TimeStretcher length does not depend on chunking", () => {
    const src = sine(440, 0.5, OUTPUT_RATE);
    const whole = new TimeStretcher(0.7, 1);
    const a = concat([whole.push([src])[0], whole.flush()[0]]);
    const b = odd(src, () => new TimeStretcher(0.7, 1));
    expect(b.length).toBe(a.length);
  });
});

describe("soft limiter", () => {
  const lim = (x: number) => {
    const p = Float32Array.of(x);
    applyVolume([p], 2);
    return p[0];
  };
  test("is identity to 0.9, bounded and continuous above", () => {
    expect(lim(0.45)).toBeCloseTo(0.9, 6);
    const above = lim(0.475);
    expect(above).toBeGreaterThan(0.9);
    expect(above).toBeLessThan(1);
    expect(lim(2.5)).toBeLessThanOrEqual(1);
    expect(lim(-2.5)).toBeGreaterThanOrEqual(-1);
    expect(Math.abs(lim(0.4499) - lim(0.4501))).toBeLessThan(1e-3);
  });
});

describe("applyVolume", () => {
  test("volume 3 never clips", () => {
    const loud = sine(440, 0.2, OUTPUT_RATE, 0.8);
    const quiet = sine(440, 0.2, OUTPUT_RATE, 0.3);
    const quietIn = quiet.slice();
    applyVolume([loud, quiet], 3);
    expect(Math.max(...Array.from(loud, Math.abs))).toBeLessThanOrEqual(1.0);
    for (let i = 0; i < quiet.length; i++) {
      if (Math.abs(quietIn[i]) > 0.05) expect(quiet[i] / quietIn[i]).toBeGreaterThan(2.94);
      if (Math.abs(quietIn[i]) > 0.05) expect(quiet[i] / quietIn[i]).toBeLessThan(3.06);
    }
  });

  test("volume 0 is silence; volume 1 is unchanged", () => {
    const a = sine(440, 0.1, OUTPUT_RATE, 0.8);
    const copy = a.slice();
    applyVolume([a], 1);
    expect(Array.from(a)).toEqual(Array.from(copy));
    applyVolume([a], 0);
    expect(a.every((x) => x === 0)).toBe(true);
  });
});

describe("applyFade", () => {
  test("fade applies the gain by output time", () => {
    const p = new Float32Array(OUTPUT_RATE).fill(1);
    applyFade([p], 0, OUTPUT_RATE, (t) => t);
    expect(p[OUTPUT_RATE / 2]).toBeCloseTo(0.5, 5);
    expect(p[0]).toBe(0);
  });

  test("the first sample sits at startOutSec", () => {
    const p = new Float32Array(100).fill(1);
    applyFade([p], 2, OUTPUT_RATE, (t) => t / 4);
    expect(p[0]).toBeCloseTo(0.5, 6);
  });
});

describe("reversePlanes and toStereo", () => {
  test("reverse flips each channel", () => {
    const out = reversePlanes([Float32Array.of(1, 2, 3), Float32Array.of(4, 5, 6)]);
    expect(Array.from(out[0])).toEqual([3, 2, 1]);
    expect(Array.from(out[1])).toEqual([6, 5, 4]);
  });

  test("toStereo copies mono and keeps the first two channels", () => {
    const mono = Float32Array.of(1, 2);
    const [l, r] = toStereo([mono]);
    expect(Array.from(l)).toEqual([1, 2]);
    expect(Array.from(r)).toEqual([1, 2]);
    expect(r).not.toBe(l);
    const [a, b] = toStereo([Float32Array.of(1), Float32Array.of(2), Float32Array.of(3)]);
    expect(a[0]).toBe(1);
    expect(b[0]).toBe(2);
  });
});
