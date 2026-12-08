import { FFT } from './fft';

/**
 * Short-time Fourier transform matching `torch.stft(..., center=True,
 * pad_mode='reflect', window=hann_window(n_fft))` and its `torch.istft`
 * inverse. Two real channels are transformed with one complex FFT
 * (left in the real part, right in the imaginary part).
 */

export function hannWindow(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i += 1) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); // periodic
  return w;
}

export interface StereoSpectrum {
  /** [frame][bin] flattened as frame * bins + bin, for each of L/R real/imag. */
  lRe: Float32Array;
  lIm: Float32Array;
  rRe: Float32Array;
  rIm: Float32Array;
  frames: number;
  bins: number;
}

function reflectIndex(i: number, n: number): number {
  // torch 'reflect': … x2 x1 | x0 x1 … xn-1 | xn-2 …
  if (n === 1) return 0;
  const period = 2 * (n - 1);
  let k = ((i % period) + period) % period;
  if (k >= n) k = period - k;
  return k;
}

export class Stft {
  readonly nFft: number;
  readonly hop: number;
  readonly bins: number;
  private readonly fft: FFT;
  private readonly window: Float64Array;
  private readonly bufRe: Float64Array;
  private readonly bufIm: Float64Array;
  private readonly outRe: Float64Array;
  private readonly outIm: Float64Array;

  constructor(nFft: number, hop: number) {
    this.nFft = nFft;
    this.hop = hop;
    this.bins = nFft / 2 + 1;
    this.fft = new FFT(nFft);
    this.window = hannWindow(nFft);
    this.bufRe = new Float64Array(nFft);
    this.bufIm = new Float64Array(nFft);
    this.outRe = new Float64Array(nFft);
    this.outIm = new Float64Array(nFft);
  }

  frameCount(length: number): number {
    return 1 + Math.floor(length / this.hop);
  }

  /** Forward STFT of a stereo pair, keeping the first `keepBins` bins. */
  forward(left: Float32Array, right: Float32Array, keepBins = this.bins): StereoSpectrum {
    const { nFft, hop, window, bufRe, bufIm, outRe, outIm } = this;
    const n = left.length;
    const pad = nFft / 2;
    const frames = this.frameCount(n);
    const bins = Math.min(keepBins, this.bins);
    const size = frames * bins;
    const spec: StereoSpectrum = {
      lRe: new Float32Array(size), lIm: new Float32Array(size),
      rRe: new Float32Array(size), rIm: new Float32Array(size),
      frames, bins,
    };
    for (let t = 0; t < frames; t += 1) {
      const start = t * hop - pad;
      for (let i = 0; i < nFft; i += 1) {
        const idx = reflectIndex(start + i, n);
        bufRe[i] = left[idx]! * window[i]!;
        bufIm[i] = right[idx]! * window[i]!;
      }
      this.fft.forward(bufRe, bufIm, outRe, outIm);
      // Unpack two real spectra from one complex FFT.
      for (let k = 0; k < bins; k += 1) {
        const nk = k === 0 ? 0 : nFft - k;
        const zr = outRe[k]!, zi = outIm[k]!, cr = outRe[nk]!, ci = -outIm[nk]!;
        const o = t * bins + k;
        spec.lRe[o] = (zr + cr) / 2;
        spec.lIm[o] = (zi + ci) / 2;
        spec.rRe[o] = (zi - ci) / 2;
        spec.rIm[o] = -(zr - cr) / 2;
      }
    }
    return spec;
  }

  /**
   * Inverse STFT (overlap-add, normalised by the summed squared window).
   * Bins beyond `spec.bins` are treated as zero. Returns `length` samples.
   */
  inverse(spec: StereoSpectrum, length: number): [Float32Array, Float32Array] {
    const { nFft, hop, window, bufRe, bufIm, outRe, outIm } = this;
    const pad = nFft / 2;
    const total = hop * (spec.frames - 1) + nFft;
    const accL = new Float64Array(total);
    const accR = new Float64Array(total);
    const env = new Float64Array(total);
    const half = nFft / 2;
    for (let t = 0; t < spec.frames; t += 1) {
      bufRe.fill(0);
      bufIm.fill(0);
      // Build Z = L + iR over all N bins using Hermitian symmetry.
      for (let k = 0; k <= half; k += 1) {
        let lr = 0, li = 0, rr = 0, ri = 0;
        if (k < spec.bins) {
          const o = t * spec.bins + k;
          lr = spec.lRe[o]!; li = spec.lIm[o]!; rr = spec.rRe[o]!; ri = spec.rIm[o]!;
        }
        if (k === 0 || k === half) { li = 0; ri = 0; }
        bufRe[k] = lr - ri;
        bufIm[k] = li + rr;
        if (k > 0 && k < half) {
          // conj(L) + i·conj(R) at N - k
          bufRe[nFft - k] = lr + ri;
          bufIm[nFft - k] = -li + rr;
        }
      }
      this.fft.inverse(bufRe, bufIm, outRe, outIm);
      const off = t * hop;
      for (let i = 0; i < nFft; i += 1) {
        const w = window[i]!;
        accL[off + i]! += outRe[i]! * w;
        accR[off + i]! += outIm[i]! * w;
        env[off + i]! += w * w;
      }
    }
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i += 1) {
      const j = i + pad;
      if (j >= total) break;
      const e = env[j]!;
      if (e > 1e-11) {
        left[i] = accL[j]! / e;
        right[i] = accR[j]! / e;
      }
    }
    return [left, right];
  }
}
