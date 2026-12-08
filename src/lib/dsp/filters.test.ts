import { describe, expect, it } from 'vitest';
import { biquad, filtfilt, lowpass } from './filters';

const sine = (freq: number, sr: number, n: number, amp = 1) =>
  Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / sr));
const rms = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i += 1) s += x[i]! ** 2;
  return Math.sqrt(s / (to - from));
};

describe('lowpass + filtfilt', () => {
  const sr = 44100;
  const n = sr; // 1 s
  it('passes low frequencies and attenuates high ones', () => {
    const c = lowpass(200, sr);
    expect(rms(filtfilt(sine(50, sr, n), c), 2000, n - 2000)).toBeGreaterThan(0.68);
    expect(rms(filtfilt(sine(5000, sr, n), c), 2000, n - 2000)).toBeLessThan(0.001);
  });
  it('is zero-phase: x - filtfilt(x) cancels a low tone almost completely', () => {
    const x = sine(40, sr, n);
    const lp = filtfilt(x, lowpass(1000, sr));
    const diff = x.map((v, i) => v - lp[i]!);
    expect(rms(diff, 2000, n - 2000)).toBeLessThan(0.01);
  });
  it('has unity DC gain', () => {
    const y = biquad(new Float32Array(4000).fill(1), lowpass(300, sr));
    expect(y[3999]).toBeCloseTo(1, 3);
  });
  it('handles empty and tiny inputs', () => {
    expect(filtfilt(new Float32Array(0), lowpass(100, sr)).length).toBe(0);
    expect(filtfilt(new Float32Array([0.5]), lowpass(100, sr)).length).toBe(1);
  });
});
