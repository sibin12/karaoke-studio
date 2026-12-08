import { describe, expect, it } from 'vitest';
import { applyFixes, describeFix, fixSamples, type PortionFix } from './fixes';
import { initialEdit, renderEdit } from './edit';

const sr = 1000;
const ones = (n = 10_000) => [new Float32Array(n).fill(0.5), new Float32Array(n).fill(0.5)];

describe('portion fixes', () => {
  it('turns one part down with smooth edges and leaves the rest alone', () => {
    const ch = applyFixes(ones(), sr, [{ id: 'a', kind: 'volume', start: 2, end: 4, gainDb: -6 }], {});
    expect(ch[0]![1000]).toBeCloseTo(0.5);
    expect(ch[0]![3000]).toBeCloseTo(0.5 * 10 ** (-6 / 20), 4);
    expect(ch[1]![5000]).toBeCloseTo(0.5);
    // Edges ramp: the first sample of the fix is barely changed.
    expect(ch[0]![2000]).toBeGreaterThan(0.49);
  });

  it('mutes a part', () => {
    const ch = applyFixes(ones(), sr, [{ id: 'm', kind: 'mute', start: 5, end: 6 }], {});
    expect(ch[0]![5500]).toBe(0);
    expect(ch[0]![6500]).toBeCloseTo(0.5);
  });

  it('swaps in another version and blends at the edges', () => {
    const alt = [new Float32Array(1000).fill(-0.25)];
    const ch = applyFixes(ones(), sr, [{ id: 'v', kind: 'version', version: 'basic', start: 1, end: 2 }], { v: alt });
    expect(ch[0]![1500]).toBeCloseTo(-0.25); // mono input feeds both channels
    expect(ch[1]![1500]).toBeCloseTo(-0.25);
    expect(ch[0]![1000]).toBeGreaterThan(0.4); // start of the crossfade
    expect(ch[0]![2100]).toBeCloseTo(0.5);
  });

  it('adds voice back at the chosen level', () => {
    const voice = [new Float32Array(1000).fill(0.2), new Float32Array(1000).fill(0.2)];
    const ch = applyFixes(ones(), sr, [{ id: 'g', kind: 'guide', start: 3, end: 4, gainDb: -6 }], { g: voice });
    expect(ch[0]![3500]).toBeCloseTo(0.5 + 0.2 * 10 ** (-6 / 20), 4);
  });

  it('skips fixes whose audio is missing', () => {
    const ch = applyFixes(ones(), sr, [{ id: 'x', kind: 'clean', start: 0, end: 1 }], {});
    expect(ch[0]![500]).toBeCloseTo(0.5);
  });

  it('clamps ranges to the audio', () => {
    expect(fixSamples({ id: 'r', kind: 'mute', start: -1, end: 99 }, sr, 10_000)).toEqual([0, 10_000]);
  });

  it('describes fixes in plain words', () => {
    const f = (o: Partial<PortionFix>) => describeFix({ id: 'd', kind: 'mute', start: 0, end: 1, ...o });
    expect(f({ kind: 'volume', gainDb: -6 })).toBe('Volume -6 dB');
    expect(f({ kind: 'version', version: 'original' })).toBe('Original song here');
    expect(f({ kind: 'guide', gainDb: -12 })).toBe('Voice brought back (-12 dB)');
  });

  it('are applied by renderEdit before cutting, without touching the source', () => {
    const src = ones();
    const edit = { ...initialEdit(10), fixes: [{ id: 'm', kind: 'mute' as const, start: 0, end: 5 }] };
    const out = renderEdit(src, sr, edit).channels[0]!;
    expect(out[2000]).toBe(0);
    expect(out[8000]).toBeCloseTo(0.5);
    expect(src[0]![2000]).toBe(0.5);
  });
});
