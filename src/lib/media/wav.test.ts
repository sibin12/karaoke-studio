import { describe, expect, it } from 'vitest';
import { encodeWav, readWavHeader } from './wav';

describe('encodeWav', () => {
  it('writes a valid 16-bit PCM header', () => {
    const left = new Float32Array(100);
    const right = new Float32Array(100);
    const wav = encodeWav([left, right], 44100);
    expect(wav.byteLength).toBe(44 + 100 * 2 * 2);
    expect(readWavHeader(wav)).toEqual({ numChannels: 2, sampleRate: 44100, bitsPerSample: 16, dataSize: 400 });
  });

  it('interleaves channels and scales/clamps samples', () => {
    const wav = encodeWav([new Float32Array([1, -1, 2]), new Float32Array([0.5, -2, Number.NaN])], 8000);
    const view = new DataView(wav, 44);
    const samples = Array.from({ length: 6 }, (_, i) => view.getInt16(i * 2, true));
    expect(samples).toEqual([32767, 16384, -32768, -32768, 32767, 0]);
  });

  it('writes 24-bit samples', () => {
    const wav = encodeWav([new Float32Array([1, -1, 0.5])], 48000, 24);
    expect(readWavHeader(wav)).toMatchObject({ bitsPerSample: 24, dataSize: 9 });
    const b = new Uint8Array(wav, 44);
    const s24 = (i: number) => ((b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16)) << 8) >> 8;
    expect([s24(0), s24(3), s24(6)]).toEqual([8388607, -8388608, 4194304]);
  });

  it('rejects bad input', () => {
    expect(() => encodeWav([], 44100)).toThrow();
    expect(() => encodeWav([new Float32Array(2), new Float32Array(3)], 44100)).toThrow(/equal length/);
    expect(() => encodeWav([new Float32Array(2)], 0)).toThrow(/sample rate/);
  });
});
