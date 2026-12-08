import { describe, expect, it } from 'vitest';
import { FFT } from './fft';
import { hannWindow, Stft } from './stft';

describe('Stft', () => {
  const nFft = 80;
  const hop = 16;
  const len = 16 * 30;
  const left = Float32Array.from({ length: len }, (_, i) => Math.sin(i * 0.21) * 0.6 + Math.sin(i * 1.7) * 0.2);
  const right = Float32Array.from({ length: len }, (_, i) => Math.cos(i * 0.05) * 0.4);

  it('produces 1 + len/hop frames (torch center=True)', () => {
    const spec = new Stft(nFft, hop).forward(left, right);
    expect(spec.frames).toBe(31);
    expect(spec.bins).toBe(41);
  });

  it('separates the two packed channels exactly', () => {
    const stft = new Stft(nFft, hop);
    const spec = stft.forward(left, right);
    // Recompute frame 5 of the right channel directly.
    const w = hannWindow(nFft);
    const re = new Float64Array(nFft);
    for (let i = 0; i < nFft; i += 1) re[i] = right[5 * hop - nFft / 2 + i]! * w[i]!;
    const oRe = new Float64Array(nFft), oIm = new Float64Array(nFft);
    new FFT(nFft).forward(re, new Float64Array(nFft), oRe, oIm);
    for (let k = 0; k < spec.bins; k += 1) {
      expect(spec.rRe[5 * spec.bins + k]).toBeCloseTo(oRe[k]!, 4);
      expect(spec.rIm[5 * spec.bins + k]).toBeCloseTo(oIm[k]!, 4);
    }
  });

  it('inverse(forward(x)) reconstructs the signal', () => {
    const stft = new Stft(nFft, hop);
    const [l, r] = stft.inverse(stft.forward(left, right), len);
    for (let i = 0; i < len; i += 7) {
      expect(l[i]).toBeCloseTo(left[i]!, 4);
      expect(r[i]).toBeCloseTo(right[i]!, 4);
    }
  });

  it('dropping only the top bin barely changes a band-limited signal', () => {
    const stft = new Stft(nFft, hop);
    const spec = stft.forward(left, right, stft.bins - 1);
    expect(spec.bins).toBe(40);
    const [l] = stft.inverse(spec, len);
    let err = 0;
    for (let i = 0; i < len; i += 1) err = Math.max(err, Math.abs(l[i]! - left[i]!));
    expect(err).toBeLessThan(0.05);
  });
});
