import { describe, expect, it } from 'vitest';
import { ChunkAssembler, planChunks, readChunk } from './chunking';

describe('chunking', () => {
  it('plans a single chunk for short audio', () => {
    const p = planChunks(100, 200, 20, 30);
    expect(p.starts).toEqual([0]);
    expect(p.keep).toBe(160);
  });

  it('covers the whole signal with overlapping chunks', () => {
    const p = planChunks(1000, 200, 20, 30);
    expect(p.stride).toBe(130);
    const last = p.starts[p.starts.length - 1]!;
    expect(last + p.keep).toBeGreaterThanOrEqual(1000);
    expect(p.paddedLength).toBe(last + 200);
  });

  it('reads chunks with the trim offset and zero padding', () => {
    const x = Float32Array.from({ length: 300 }, (_, i) => i + 1);
    const p = planChunks(300, 100, 10, 0);
    const c0 = readChunk(p, x, 0);
    expect(Array.from(c0.slice(0, 12))).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2]);
    const cLast = readChunk(p, x, p.starts.length - 1);
    expect(cLast[cLast.length - 1]).toBe(0);
  });

  it('identity processing reconstructs the input exactly, with and without crossfade', () => {
    const x = Float32Array.from({ length: 5000 }, (_, i) => Math.sin(i * 0.03));
    for (const xf of [0, 64]) {
      const p = planChunks(x.length, 512, 64, xf);
      const asm = new ChunkAssembler(p, 1);
      p.starts.forEach((_, i) => asm.add(i, [readChunk(p, x, i)]));
      const [y] = asm.finish();
      for (let i = 0; i < x.length; i += 1) expect(y![i]).toBeCloseTo(x[i]!, 6);
    }
  });

  it('blends differing chunks smoothly (no step at boundaries)', () => {
    // Chunk i outputs a constant equal to i: the result must ramp, never jump by 1.
    const p = planChunks(4000, 512, 64, 128);
    const asm = new ChunkAssembler(p, 1);
    p.starts.forEach((_, i) => asm.add(i, [new Float32Array(512).fill(i)]));
    const [y] = asm.finish();
    let maxStep = 0;
    for (let i = 1; i < y!.length; i += 1) maxStep = Math.max(maxStep, Math.abs(y![i]! - y![i - 1]!));
    expect(maxStep).toBeLessThan(0.02);
  });
});
