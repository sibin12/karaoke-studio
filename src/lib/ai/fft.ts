/**
 * Complex FFT for sizes N = q · 2^p with a small odd q (e.g. 5120 = 5·1024,
 * 6144 = 3·2048, 7680 = 15·512), which is what MDX-Net models use.
 *
 * One Cooley–Tukey step splits the input into q interleaved sequences,
 * transforms each with an iterative radix-2 FFT of size P = 2^p, then
 * combines them: X[k] = Σ_r W_N^{rk} · F_r[k mod P].
 */
export class FFT {
  readonly size: number;
  private readonly q: number;
  private readonly p: number;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly rev: Uint32Array;
  private readonly subRe: Float64Array;
  private readonly subIm: Float64Array;

  constructor(size: number) {
    if (!Number.isInteger(size) || size < 1) throw new Error(`FFT: invalid size ${size}`);
    let p = 1;
    while (size % (p * 2) === 0) p *= 2;
    const q = size / p;
    if (q > 64) throw new Error(`FFT: size ${size} has an odd factor ${q} that is too large`);
    this.size = size;
    this.p = p;
    this.q = q;
    this.cos = new Float64Array(size);
    this.sin = new Float64Array(size);
    for (let j = 0; j < size; j += 1) {
      this.cos[j] = Math.cos((2 * Math.PI * j) / size);
      this.sin[j] = -Math.sin((2 * Math.PI * j) / size);
    }
    const bits = Math.round(Math.log2(p));
    this.rev = new Uint32Array(p);
    for (let i = 0; i < p; i += 1) {
      let r = 0;
      for (let b = 0; b < bits; b += 1) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.subRe = new Float64Array(size);
    this.subIm = new Float64Array(size);
  }

  /** Forward transform (e^{-2πi nk/N}); results written to outRe/outIm. */
  forward(inRe: ArrayLike<number>, inIm: ArrayLike<number>, outRe: Float64Array, outIm: Float64Array): void {
    const { q, p, rev, subRe, subIm } = this;
    // Sub-FFTs: sequence r is x[r], x[r+q], x[r+2q], …
    for (let r = 0; r < q; r += 1) {
      const off = r * p;
      for (let m = 0; m < p; m += 1) {
        const src = m * q + r;
        subRe[off + rev[m]!] = inRe[src]!;
        subIm[off + rev[m]!] = inIm[src]!;
      }
      this.radix2(off);
    }
    if (q === 1) {
      outRe.set(subRe);
      outIm.set(subIm);
      return;
    }
    // Combine.
    const N = this.size;
    for (let k = 0; k < N; k += 1) {
      const km = k % p;
      let re = 0;
      let im = 0;
      for (let r = 0; r < q; r += 1) {
        const tw = (r * k) % N;
        const c = this.cos[tw]!;
        const s = this.sin[tw]!;
        const a = subRe[r * p + km]!;
        const b = subIm[r * p + km]!;
        re += a * c - b * s;
        im += a * s + b * c;
      }
      outRe[k] = re;
      outIm[k] = im;
    }
  }

  /** Inverse transform including the 1/N scale. */
  inverse(inRe: ArrayLike<number>, inIm: ArrayLike<number>, outRe: Float64Array, outIm: Float64Array): void {
    const N = this.size;
    const negIm = new Float64Array(N);
    for (let i = 0; i < N; i += 1) negIm[i] = -inIm[i]!;
    this.forward(inRe, negIm, outRe, outIm);
    for (let i = 0; i < N; i += 1) {
      outRe[i]! /= N;
      outIm[i] = -outIm[i]! / N;
    }
  }

  /** In-place iterative radix-2 on subRe/subIm[off, off+P), input already bit-reversed. */
  private radix2(off: number): void {
    const { p, subRe: re, subIm: im } = this;
    const stride = this.size / p; // twiddle index step for the full-size table
    for (let len = 2; len <= p; len *= 2) {
      const half = len / 2;
      const step = (p / len) * stride;
      for (let i = 0; i < p; i += len) {
        for (let j = 0; j < half; j += 1) {
          const c = this.cos[j * step]!;
          const s = this.sin[j * step]!;
          const a = off + i + j;
          const b = a + half;
          const tr = re[b]! * c - im[b]! * s;
          const ti = re[b]! * s + im[b]! * c;
          re[b] = re[a]! - tr;
          im[b] = im[a]! - ti;
          re[a]! += tr;
          im[a]! += ti;
        }
      }
    }
  }
}
