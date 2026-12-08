/** Level and content analysis used by Basic Karaoke and the competition checks. */

export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

export function gainToDb(gain: number): number {
  return gain <= 0 ? -Infinity : 20 * Math.log10(gain);
}

export function peak(channels: readonly Float32Array[]): number {
  let p = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i += 1) {
      const a = Math.abs(ch[i]!);
      if (a > p) p = a;
    }
  }
  return p;
}

/**
 * How different left and right are: side energy / mid energy.
 * ≈ 0 for mono (L = R) — centre cancellation would erase everything.
 */
export function stereoWidth(channels: readonly Float32Array[]): number {
  const l = channels[0];
  const r = channels[1];
  if (!l || !r) return 0;
  let mid = 0;
  let side = 0;
  for (let i = 0; i < l.length; i += 1) {
    const m = (l[i]! + r[i]!) * 0.5;
    const s = (l[i]! - r[i]!) * 0.5;
    mid += m * m;
    side += s * s;
  }
  return mid === 0 ? (side === 0 ? 0 : Infinity) : side / mid;
}

/** Stereo width below which Basic Karaoke can't work (effectively mono). */
export const MONO_WIDTH = 0.001;

/**
 * RMS per window of `windowSec`, averaging the energy of each channel.
 * (Not a mono mix-down: out-of-phase content, such as Basic Karaoke output,
 * would cancel and look silent.)
 */
export function rmsEnvelope(channels: readonly Float32Array[], sampleRate: number, windowSec = 0.05): Float32Array {
  const n = channels[0]?.length ?? 0;
  const win = Math.max(1, Math.round(windowSec * sampleRate));
  const count = Math.ceil(n / win);
  const out = new Float32Array(count);
  const inv = 1 / Math.max(1, channels.length);
  for (let w = 0; w < count; w += 1) {
    const start = w * win;
    const end = Math.min(n, start + win);
    let sum = 0;
    for (const ch of channels) {
      for (let i = start; i < end; i += 1) sum += ch[i]! * ch[i]!;
    }
    out[w] = Math.sqrt((sum * inv) / Math.max(1, end - start));
  }
  return out;
}

export interface SilenceInfo {
  /** Seconds of silence at the start. */
  leading: number;
  /** Seconds of silence at the end. */
  trailing: number;
  /** Silent gaps inside the audio longer than `minGap` seconds. */
  gaps: { start: number; end: number }[];
}

export function detectSilence(
  channels: readonly Float32Array[],
  sampleRate: number,
  thresholdDb = -50,
  minGap = 2,
): SilenceInfo {
  const windowSec = 0.05;
  const env = rmsEnvelope(channels, sampleRate, windowSec);
  const threshold = dbToGain(thresholdDb);
  const duration = (channels[0]?.length ?? 0) / sampleRate;
  let first = -1;
  let last = -1;
  for (let i = 0; i < env.length; i += 1) {
    if (env[i]! > threshold) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) return { leading: duration, trailing: duration, gaps: [] };

  const gaps: { start: number; end: number }[] = [];
  let runStart = -1;
  for (let i = first; i <= last + 1; i += 1) {
    const silent = i <= last && env[i]! <= threshold;
    if (silent && runStart < 0) runStart = i;
    if (!silent && runStart >= 0) {
      if ((i - runStart) * windowSec >= minGap) gaps.push({ start: runStart * windowSec, end: i * windowSec });
      runStart = -1;
    }
  }
  return {
    leading: first * windowSec,
    trailing: Math.max(0, duration - (last + 1) * windowSec),
    gaps,
  };
}

/**
 * True when the audio stops at full level (a hard cut) instead of fading or
 * ending naturally: the last 100 ms is within 12 dB of the song's loud level.
 */
export function endsAbruptly(channels: readonly Float32Array[], sampleRate: number): boolean {
  const env = rmsEnvelope(channels, sampleRate, 0.1);
  if (env.length < 3) return false;
  const sorted = Array.from(env).sort((a, b) => a - b);
  const loud = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
  const tail = env[env.length - 1]!;
  return loud > 0 && tail > loud * dbToGain(-12);
}
