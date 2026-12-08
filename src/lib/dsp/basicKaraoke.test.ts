import { describe, expect, it } from 'vitest';
import { basicKaraoke, DEFAULT_BASIC_OPTIONS } from './basicKaraoke';

const sr = 44100;
const n = sr;
const sine = (f: number, amp: number) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / sr));
const rms = (x: Float32Array) => {
  let s = 0;
  for (let i = 4000; i < n - 4000; i += 1) s += x[i]! ** 2;
  return Math.sqrt(s / (n - 8000));
};

describe('basicKaraoke', () => {
  // "Vocal" 1 kHz in the centre, "bass" 60 Hz in the centre, "guitar" 2 kHz hard left.
  const voice = sine(1000, 0.5);
  const bass = sine(60, 0.5);
  const guitar = sine(2000, 0.3);
  const left = voice.map((v, i) => v + bass[i]! + guitar[i]!);
  const right = voice.map((v, i) => v + bass[i]!);

  it('removes the centred voice but keeps centred bass and side instruments', () => {
    const { instrumental, vocals } = basicKaraoke([left, right], sr, DEFAULT_BASIC_OPTIONS);
    const [l, r] = instrumental as [Float32Array, Float32Array];
    // Right had voice + bass. Voice is gone, bass kept; the hard-left guitar
    // leaks in at -½ because half of it sits in the centre mix (known limitation).
    const residualR = r.map((v, i) => v - bass[i]! + guitar[i]! / 2);
    expect(rms(residualR)).toBeLessThan(0.02);
    // Left keeps the guitar (half of it was in "mid", so half is cancelled — a known limitation).
    expect(rms(l.map((v, i) => v - bass[i]!))).toBeGreaterThan(0.05);
    expect(rms(vocals[0]!)).toBeGreaterThan(0.3);
  });

  it('strength 0 leaves the audio untouched', () => {
    const { instrumental } = basicKaraoke([left, right], sr, { ...DEFAULT_BASIC_OPTIONS, strength: 0 });
    expect(instrumental[0]![1234]).toBeCloseTo(left[1234]!, 5);
  });

  it('channel modes pick one side', () => {
    const { instrumental } = basicKaraoke([left, right], sr, { ...DEFAULT_BASIC_OPTIONS, channelMode: 'right' });
    expect(Array.from(instrumental[0]!.slice(0, 10))).toEqual(Array.from(right.slice(0, 10)));
    expect(Array.from(instrumental[1]!.slice(0, 10))).toEqual(Array.from(right.slice(0, 10)));
  });

  it('wipes mono input (which is why the UI warns about mono files)', () => {
    const { instrumental } = basicKaraoke([voice], sr, DEFAULT_BASIC_OPTIONS);
    expect(rms(instrumental[0]!)).toBeLessThan(0.02);
  });
});
