import { describe, expect, it } from 'vitest';
import { FFT } from './fft';

function naive(re: number[], im: number[]) {
  const n = re.length;
  const oRe = new Array<number>(n).fill(0);
  const oIm = new Array<number>(n).fill(0);
  for (let k = 0; k < n; k += 1) {
    for (let t = 0; t < n; t += 1) {
      const a = (-2 * Math.PI * t * k) / n;
      oRe[k]! += re[t]! * Math.cos(a) - im[t]! * Math.sin(a);
      oIm[k]! += re[t]! * Math.sin(a) + im[t]! * Math.cos(a);
    }
  }
  return { oRe, oIm };
}

describe('FFT', () => {
  it.each([1, 2, 8, 12, 20, 40, 80, 96, 160])('matches a naive DFT for N=%i', (n) => {
    const re = Array.from({ length: n }, (_, i) => Math.sin(i * 1.3) + (i % 3));
    const im = Array.from({ length: n }, (_, i) => Math.cos(i * 0.7) * 0.5);
    const fft = new FFT(n);
    const oRe = new Float64Array(n);
    const oIm = new Float64Array(n);
    fft.forward(re, im, oRe, oIm);
    const ref = naive(re, im);
    for (let k = 0; k < n; k += 1) {
      expect(oRe[k]).toBeCloseTo(ref.oRe[k]!, 8);
      expect(oIm[k]).toBeCloseTo(ref.oIm[k]!, 8);
    }
  });

  it('round-trips at the model size 5120', () => {
    const n = 5120;
    const re = Float64Array.from({ length: n }, (_, i) => Math.sin(i * 0.01) + Math.random() * 0.1);
    const im = new Float64Array(n);
    const fft = new FFT(n);
    const fRe = new Float64Array(n), fIm = new Float64Array(n), bRe = new Float64Array(n), bIm = new Float64Array(n);
    fft.forward(re, im, fRe, fIm);
    fft.inverse(fRe, fIm, bRe, bIm);
    for (let i = 0; i < n; i += 97) {
      expect(bRe[i]).toBeCloseTo(re[i]!, 9);
      expect(bIm[i]).toBeCloseTo(0, 9);
    }
  });

  it('rejects sizes with a large odd factor', () => {
    expect(() => new FFT(131 * 4)).toThrow();
  });
});
