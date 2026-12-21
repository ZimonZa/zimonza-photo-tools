/**
 * Pure audio processing on planar Float32Array channels: stereo conversion,
 * resampling, pitch-preserving time-stretch (WSOLA), volume with a soft
 * limiter, fades and reversal. No browser APIs, so it is unit-tested in Node.
 */

/** Every clip's audio is normalised to this rate. */
export const OUTPUT_RATE = 48_000;

/** A growable FIFO of samples addressed by absolute index. */
class Fifo {
  data = new Float32Array(8192);
  /** Absolute index of data[0]. */
  base = 0;
  length = 0;

  get end(): number {
    return this.base + this.length;
  }

  append(src: Float32Array, count = src.length): void {
    const need = this.length + count;
    if (need > this.data.length) {
      const next = new Float32Array(Math.max(need, this.data.length * 2));
      next.set(this.data.subarray(0, this.length));
      this.data = next;
    }
    this.data.set(src.subarray(0, count), this.length);
    this.length += count;
  }

  appendZeros(count: number): void {
    this.append(new Float32Array(count));
  }

  /** Drops everything before the absolute index `abs`. */
  discardTo(abs: number): void {
    const n = Math.min(Math.max(0, abs - this.base), this.length);
    if (n === 0) return;
    this.data.copyWithin(0, n, this.length);
    this.length -= n;
    this.base += n;
  }

  /** Removes and returns up to `count` samples from the front. */
  take(count: number): Float32Array {
    const n = Math.min(count, this.length);
    const out = this.data.slice(0, n);
    this.discardTo(this.base + n);
    return out;
  }
}

/** Linear-interpolation resampler, stateful across pushes. */
export class Resampler {
  private readonly step: number;
  private readonly bufs: Fifo[];
  private totalIn = 0;
  private emitted = 0;

  constructor(
    private readonly fromRate: number,
    private readonly toRate: number,
    private readonly channels: number,
  ) {
    this.step = fromRate / toRate;
    this.bufs = Array.from({ length: channels }, () => new Fifo());
  }

  push(planes: Float32Array[]): Float32Array[] {
    if (this.fromRate === this.toRate) return planes.map((p) => p.slice());
    for (let c = 0; c < this.channels; c++) this.bufs[c].append(planes[c]);
    this.totalIn += planes[0].length;
    return this.drain(false);
  }

  flush(): Float32Array[] {
    if (this.fromRate === this.toRate) return Array.from({ length: this.channels }, () => new Float32Array(0));
    return this.drain(true);
  }

  /** Output sample n reads input position n * step; the total is round(in * to / from). */
  private drain(final: boolean): Float32Array[] {
    const f0 = this.bufs[0];
    const end = f0.end;
    const target = Math.round((this.totalIn * this.toRate) / this.fromRate);
    // Interior positions need sample i + 1; only the final flush may clamp to the last sample.
    const limit = final ? end : end - 1;
    let count = limit > this.emitted * this.step ? Math.ceil((limit - this.emitted * this.step) / this.step) : 0;
    count = Math.max(0, Math.min(count, target - this.emitted));
    const out = Array.from({ length: this.channels }, () => new Float32Array(count));
    for (let c = 0; c < this.channels; c++) {
      const buf = this.bufs[c];
      const o = out[c];
      for (let n = 0; n < count; n++) {
        const abs = (this.emitted + n) * this.step;
        const i = Math.floor(abs);
        const fr = abs - i;
        const a = buf.data[i - buf.base];
        const b = i + 1 < end ? buf.data[i + 1 - buf.base] : a;
        o[n] = a + (b - a) * fr;
      }
    }
    this.emitted += count;
    const keep = Math.floor(this.emitted * this.step);
    for (const b of this.bufs) b.discardTo(keep);
    return out;
  }
}

const FRAME = 2048;
const HOP_OUT = FRAME / 2;
const SEARCH = 512;
const COARSE_STRIDE = 4;
const REFINE = COARSE_STRIDE - 1;
const HANN = (() => {
  const w = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME);
  return w;
})();

/**
 * Pitch-preserving time-stretch (WSOLA): 2048-sample Hann frames at 50 %
 * overlap, output hop 1024, input hop 1024 x speed, each frame nudged +-512
 * samples to best continue the previous one (channel 0 decides for all).
 * Output length tracks input / speed. Speed 1 passes data through unchanged.
 */
export class TimeStretcher {
  private readonly hopIn: number;
  private readonly inputs: Fifo[];
  private readonly ready: Fifo[];
  private readonly acc: Float32Array[];
  private frameIndex = 0;
  private prevStart = 0;
  private totalIn = 0;
  private emitted = 0;

  constructor(
    private readonly speed: number,
    private readonly channels: number,
    private readonly rate = OUTPUT_RATE,
  ) {
    if (!(speed > 0)) throw new RangeError("speed must be positive");
    this.hopIn = HOP_OUT * speed;
    this.inputs = Array.from({ length: channels }, () => new Fifo());
    this.ready = Array.from({ length: channels }, () => new Fifo());
    this.acc = Array.from({ length: channels }, () => new Float32Array(FRAME));
  }

  /** Sample rate this stretcher was built for. */
  get sampleRate(): number {
    return this.rate;
  }

  push(planes: Float32Array[]): Float32Array[] {
    if (this.speed === 1) return planes.map((p) => p.slice());
    for (let c = 0; c < this.channels; c++) this.inputs[c].append(planes[c]);
    this.totalIn += planes[0].length;
    this.process(false);
    this.trimInput();
    return this.release(Math.floor(this.totalIn / this.speed));
  }

  flush(): Float32Array[] {
    if (this.speed === 1) return Array.from({ length: this.channels }, () => new Float32Array(0));
    for (const f of this.inputs) f.appendZeros(FRAME + 2 * SEARCH);
    this.process(true);
    return this.release(Math.round(this.totalIn / this.speed));
  }

  /** Hands out finished samples, never past `limit` total output samples. */
  private release(limit: number): Float32Array[] {
    const n = Math.max(0, Math.min(this.ready[0].length, limit - this.emitted));
    this.emitted += n;
    return this.ready.map((r) => r.take(n));
  }

  private process(final: boolean): void {
    for (;;) {
      const nominal = Math.round(this.frameIndex * this.hopIn);
      if (final ? nominal >= this.totalIn : nominal + SEARCH + FRAME > this.inputs[0].end) return;
      // On flush never read the zero padding as content: replay real material instead.
      const maxStart = final && this.totalIn >= FRAME ? this.totalIn - FRAME : Infinity;
      const p = Math.min(nominal, maxStart);
      const start = this.frameIndex === 0 ? 0 : this.bestStart(p, Math.min(p + SEARCH, maxStart));
      this.addFrame(start);
      this.prevStart = start;
      this.frameIndex++;
    }
  }

  /** Drops input no later frame can read (done once per push, not per frame). */
  private trimInput(): void {
    const nextP = Math.round(this.frameIndex * this.hopIn);
    // Also keep what a clamped final frame may search (start <= totalIn - FRAME).
    const keep = Math.max(0, Math.min(this.prevStart + HOP_OUT, nextP - SEARCH, this.totalIn - FRAME - SEARCH));
    for (const f of this.inputs) f.discardTo(keep);
  }

  /** Window the frame at `start`, overlap-add, and finish the first hop. */
  private addFrame(start: number): void {
    const first = this.frameIndex === 0;
    for (let c = 0; c < this.channels; c++) {
      const f = this.inputs[c];
      const off = start - f.base;
      const acc = this.acc[c];
      for (let i = 0; i < FRAME; i++) {
        const w = first && i < HOP_OUT ? 1 : HANN[i];
        acc[i] += f.data[off + i] * w;
      }
      this.ready[c].append(acc, HOP_OUT);
      acc.copyWithin(0, HOP_OUT, FRAME);
      acc.fill(0, HOP_OUT);
    }
  }

  /** Candidate start near `p` that best continues the previous frame. */
  private bestStart(p: number, hi: number): number {
    const f = this.inputs[0];
    const data = f.data;
    const tpl = this.prevStart + HOP_OUT - f.base;
    const lo = Math.max(0, p - SEARCH);
    let best = p;
    let bestScore = -Infinity;
    const score = (c: number, stride: number): number => {
      const cand = c - f.base;
      let xy = 0;
      let yy = 0;
      for (let i = 0; i < HOP_OUT; i += stride) {
        const y = data[cand + i];
        xy += data[tpl + i] * y;
        yy += y * y;
      }
      return xy / Math.sqrt(yy + 1e-9);
    };
    // Coarse pass on a decimated grid, centre first so ties keep the nominal spot.
    for (let c = p; c >= lo; c -= COARSE_STRIDE) {
      const s = score(c, COARSE_STRIDE);
      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    }
    for (let c = p + COARSE_STRIDE; c <= hi; c += COARSE_STRIDE) {
      const s = score(c, COARSE_STRIDE);
      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    }
    // Fine pass around the coarse winner.
    const coarse = best;
    bestScore = -Infinity;
    for (let c = Math.max(lo, coarse - REFINE); c <= Math.min(hi, coarse + REFINE); c++) {
      const s = score(c, 1);
      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    }
    return best;
  }
}

/** Soft limiter: below 0.9 untouched, above it tanh-rounded toward 1. */
function softLimit(x: number): number {
  const a = Math.abs(x);
  if (a <= 0.9) return x;
  return Math.sign(x) * (0.9 + 0.1 * Math.tanh((a - 0.9) / 0.1));
}

/**
 * Scales every sample in place; peaks are soft-limited, never hard-clipped.
 * Volume 1 (100 %) leaves the audio untouched, bit-exact, like the plain path.
 */
export function applyVolume(planes: Float32Array[], volume: number): void {
  if (volume === 1) return;
  for (const p of planes) {
    for (let i = 0; i < p.length; i++) p[i] = softLimit(p[i] * volume);
  }
}

/**
 * Multiplies by `gainAt(output seconds)` in place. Sample 0 of `planes` is at
 * `startOutSec`; sample i is at `startOutSec + i / rate`.
 */
export function applyFade(
  planes: Float32Array[],
  startOutSec: number,
  rate: number,
  gainAt: (outSec: number) => number,
): void {
  const n = planes.reduce((m, p) => Math.max(m, p.length), 0);
  for (let i = 0; i < n; i++) {
    const g = gainAt(startOutSec + i / rate);
    for (const p of planes) if (i < p.length) p[i] *= g;
  }
}

/** A reversed copy of every channel. */
export function reversePlanes(planes: Float32Array[]): Float32Array[] {
  return planes.map((p) => {
    const out = new Float32Array(p.length);
    for (let i = 0, j = p.length - 1; j >= 0; i++, j--) out[i] = p[j];
    return out;
  });
}

/**
 * Mono is copied to both channels; more than two channels keep the first two.
 * For two or more channels this returns the caller's own planes, so do not
 * modify the result in place while the decoder still owns them.
 */
export function toStereo(planes: Float32Array[]): [Float32Array, Float32Array] {
  if (planes.length === 0) throw new RangeError("no audio channels");
  if (planes.length === 1) return [planes[0].slice(), planes[0].slice()];
  return [planes[0], planes[1]];
}
