import { filtfilt, lowpass } from './filters';

/**
 * "Basic Karaoke" — traditional vocal reduction, no AI.
 *
 * Most studio mixes put the lead vocal in the centre (identical in left and
 * right). Subtracting the centre removes it, but also removes everything
 * else in the centre (bass, kick, often snare). So we only cancel the centre
 * inside a "voice band" (between `bassKeepHz` and `trebleKeepHz`), using
 * zero-phase filters so the band split is exact.
 *
 * This cannot perfectly remove vocals: reverb, stereo backing vocals and
 * centred instruments in the same band are affected too.
 */

export type ChannelMode =
  /** Normal stereo centre cancellation. */
  | 'stereo'
  /** Old recordings: keep only the left channel (vocal hard-panned right). */
  | 'left'
  /** Keep only the right channel (vocal hard-panned left). */
  | 'right';

export interface BasicKaraokeOptions {
  /** 0 = untouched, 1 = full centre cancellation in the voice band. */
  strength: number;
  /** Centre content below this frequency is kept (bass, kick). */
  bassKeepHz: number;
  /** Centre content above this frequency is kept (cymbals, air). 0 disables. */
  trebleKeepHz: number;
  channelMode: ChannelMode;
}

export const DEFAULT_BASIC_OPTIONS: BasicKaraokeOptions = {
  strength: 1,
  bassKeepHz: 160,
  trebleKeepHz: 0,
  channelMode: 'stereo',
};

export interface StemPair {
  instrumental: Float32Array[];
  vocals: Float32Array[];
}

/** Extract the band [lo, hi) of a signal with zero-phase filters. */
function band(x: Float32Array, sampleRate: number, loHz: number, hiHz: number): Float32Array {
  const low = filtfilt(x, lowpass(loHz, sampleRate));
  const top = hiHz > loHz && hiHz < sampleRate / 2 ? filtfilt(x, lowpass(hiHz, sampleRate)) : x;
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i += 1) out[i] = top[i]! - low[i]!;
  return out;
}

export function basicKaraoke(channels: readonly Float32Array[], sampleRate: number, opts: BasicKaraokeOptions): StemPair {
  const left = channels[0];
  if (!left) throw new Error('No audio to process');
  const right = channels[1] ?? left;
  const n = left.length;
  const strength = Math.min(1, Math.max(0, opts.strength));

  if (opts.channelMode !== 'stereo') {
    const keep = opts.channelMode === 'left' ? left : right;
    const drop = opts.channelMode === 'left' ? right : left;
    return { instrumental: [keep.slice(), keep.slice()], vocals: [drop.slice(), drop.slice()] };
  }

  const mid = new Float32Array(n);
  for (let i = 0; i < n; i += 1) mid[i] = (left[i]! + right[i]!) * 0.5;
  const voice = band(mid, sampleRate, opts.bassKeepHz, opts.trebleKeepHz);

  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  const vocal = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const v = voice[i]! * strength;
    outL[i] = left[i]! - v;
    outR[i] = right[i]! - v;
    vocal[i] = v;
  }
  return { instrumental: [outL, outR], vocals: [vocal, vocal.slice()] };
}
