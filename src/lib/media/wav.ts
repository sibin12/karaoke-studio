/**
 * Encode planar float PCM (one Float32Array per channel, samples in -1..1)
 * as a 16- or 24-bit little-endian PCM WAV file.
 */
export function encodeWav(channels: readonly Float32Array[], sampleRate: number, bitDepth: 16 | 24 = 16): ArrayBuffer {
  if (channels.length === 0) throw new Error('encodeWav: at least one channel is required');
  if (!Number.isInteger(sampleRate) || sampleRate <= 0) {
    throw new Error(`encodeWav: invalid sample rate ${sampleRate}`);
  }
  const frames = channels[0]!.length;
  for (const ch of channels) {
    if (ch.length !== frames) throw new Error('encodeWav: channels must have equal length');
  }

  const numChannels = channels.length;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = frames * blockAlign;
  if (44 + dataSize > 0xffffffff) throw new Error('encodeWav: audio too long for a WAV file (4 GB limit)');

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  let o = 0;
  const str = (s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(o++, s.charCodeAt(i));
  };
  const u32 = (v: number) => {
    view.setUint32(o, v, true);
    o += 4;
  };
  const u16 = (v: number) => {
    view.setUint16(o, v, true);
    o += 2;
  };

  str('RIFF');
  u32(36 + dataSize);
  str('WAVE');
  str('fmt ');
  u32(16); // PCM fmt chunk size
  u16(1); // PCM
  u16(numChannels);
  u32(sampleRate);
  u32(sampleRate * blockAlign);
  u16(blockAlign);
  u16(bitDepth);
  str('data');
  u32(dataSize);

  for (let i = 0; i < frames; i += 1) {
    for (let c = 0; c < numChannels; c += 1) {
      const raw = channels[c]![i]!;
      const s = Number.isNaN(raw) ? 0 : Math.max(-1, Math.min(1, raw));
      if (bitDepth === 16) {
        view.setInt16(o, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
        o += 2;
      } else {
        const v = s < 0 ? Math.round(s * 0x800000) : Math.round(s * 0x7fffff);
        view.setUint8(o, v & 0xff);
        view.setUint8(o + 1, (v >> 8) & 0xff);
        view.setUint8(o + 2, (v >> 16) & 0xff);
        o += 3;
      }
    }
  }
  return buffer;
}

export interface WavHeader {
  numChannels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataSize: number;
}

/** Read the header of a canonical PCM WAV (used by tests and sanity checks). */
export function readWavHeader(buffer: ArrayBuffer): WavHeader {
  const view = new DataView(buffer);
  const tag = (offset: number) =>
    String.fromCharCode(...new Uint8Array(buffer, offset, 4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file');
  return {
    numChannels: view.getUint16(22, true),
    sampleRate: view.getUint32(24, true),
    bitsPerSample: view.getUint16(34, true),
    dataSize: view.getUint32(40, true),
  };
}
