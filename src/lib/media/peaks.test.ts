import { describe, expect, it } from 'vitest';
import { computePeaks } from './peaks';

describe('computePeaks', () => {
  it('finds min and max per bucket', () => {
    const ch = new Float32Array([0.1, -0.5, 0.9, 0.2, -0.1, -0.8, 0.3, 0.4]);
    const p = computePeaks([ch], 8, 2);
    expect(Array.from(p.max)).toEqual([expect.closeTo(0.9), expect.closeTo(0.4)]);
    expect(Array.from(p.min)).toEqual([expect.closeTo(-0.5), expect.closeTo(-0.8)]);
    expect(p.bucketDuration).toBe(0.5);
  });

  it('takes extremes over all channels, so opposite-phase content stays visible', () => {
    const p = computePeaks([new Float32Array([0.5, 0.2]), new Float32Array([-0.5, -0.2])], 2, 1);
    expect(p.max[0]).toBeCloseTo(0.5);
    expect(p.min[0]).toBeCloseTo(-0.5);
  });

  it('handles more buckets than samples and empty input', () => {
    expect(computePeaks([new Float32Array([0.5])], 1, 4).max.length).toBe(4);
    const empty = computePeaks([], 44100, 10);
    expect(empty.max.length).toBe(10);
    expect(empty.bucketDuration).toBe(0);
  });
});
