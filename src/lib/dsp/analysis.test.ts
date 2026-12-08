import { describe, expect, it } from 'vitest';
import { dbToGain, detectSilence, endsAbruptly, gainToDb, peak, stereoWidth } from './analysis';

const sr = 1000;
const tone = (n: number, amp = 0.5) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin(i * 0.7));

describe('analysis', () => {
  it('converts dB', () => {
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
    expect(gainToDb(1)).toBe(0);
    expect(gainToDb(0)).toBe(-Infinity);
  });
  it('finds the peak', () => {
    expect(peak([new Float32Array([0.1, -0.9]), new Float32Array([0.5])])).toBeCloseTo(0.9);
  });
  it('measures stereo width', () => {
    const x = tone(1000);
    expect(stereoWidth([x, x])).toBe(0);
    expect(stereoWidth([x, x.map((v) => -v)])).toBe(Infinity);
    expect(stereoWidth([x])).toBe(0);
  });
  it('detects leading, trailing and inner silence', () => {
    const x = new Float32Array(10_000); // 10 s at 1 kHz
    x.set(tone(2000), 1000); // sound 1–3 s
    x.set(tone(2000), 6000); // sound 6–8 s
    const s = detectSilence([x], sr, -50, 2);
    expect(s.leading).toBeCloseTo(1, 1);
    expect(s.trailing).toBeCloseTo(2, 1);
    expect(s.gaps).toHaveLength(1);
    expect(s.gaps[0]!.start).toBeCloseTo(3, 1);
    expect(s.gaps[0]!.end).toBeCloseTo(6, 1);
  });
  it('does not mistake out-of-phase stereo for silence', () => {
    const x = tone(3000);
    const s = detectSilence([x, x.map((v) => -v)], sr);
    expect(s.leading).toBe(0);
    expect(s.trailing).toBe(0);
  });
  it('reports all-silence', () => {
    const s = detectSilence([new Float32Array(3000)], sr);
    expect(s.leading).toBe(3);
  });
  it('spots a hard cut vs a fade', () => {
    const hard = tone(5000);
    expect(endsAbruptly([hard], sr)).toBe(true);
    const faded = hard.map((v, i) => (i > 4000 ? v * (1 - (i - 4000) / 1000) ** 3 : v));
    expect(endsAbruptly([faded], sr)).toBe(false);
  });
});
