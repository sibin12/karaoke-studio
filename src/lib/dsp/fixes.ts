import { dbToGain } from './analysis';

/**
 * A change to one part of the song (times in SOURCE seconds). Fixes only
 * change sample values, never timing, so they combine freely with cuts.
 *
 * - volume:  turn this part up or down by `gainDb`
 * - mute:    silence this part
 * - version: play another version here (AI karaoke, Basic karaoke or original)
 * - clean:   replace with a second AI pass over this part (removes more voice)
 * - guide:   add some of the separated voice back, at `gainDb`
 */
export type FixKind = 'volume' | 'mute' | 'version' | 'clean' | 'guide';

export interface PortionFix {
  id: string;
  kind: FixKind;
  start: number;
  end: number;
  gainDb?: number;
  version?: 'ai' | 'basic' | 'original';
  /** For `clean`: which track the cleaned audio was made from (e.g. "karaoke:ai"). */
  basis?: string;
}

/** Fade at each edge of a fix so it blends in without clicks. */
export const FIX_FADE = 0.03;

/** Sample range [a, b) of a fix. */
export function fixSamples(fix: PortionFix, sampleRate: number, length: number): [number, number] {
  const a = Math.max(0, Math.min(length, Math.round(fix.start * sampleRate)));
  const b = Math.max(a, Math.min(length, Math.round(fix.end * sampleRate)));
  return [a, b];
}

/** 0→1 over the first `f` samples, 1 in the middle, 1→0 over the last `f`. */
function edgeWeight(k: number, len: number, f: number): number {
  if (f <= 0) return 1;
  if (k < f) return (k + 0.5) / f;
  if (k >= len - f) return (len - k - 0.5) / f;
  return 1;
}

/**
 * Apply fixes in order, modifying `channels` in place (pass a copy).
 * Fixes whose input audio is missing are skipped.
 */
export function applyFixes(
  channels: Float32Array[],
  sampleRate: number,
  fixes: readonly PortionFix[],
  inputs: Record<string, Float32Array[]>,
): Float32Array[] {
  const length = channels[0]?.length ?? 0;
  for (const fix of fixes) {
    const [a, b] = fixSamples(fix, sampleRate, length);
    const len = b - a;
    if (len <= 0) continue;
    const f = Math.min(Math.round(FIX_FADE * sampleRate), Math.floor(len / 4));
    const input = inputs[fix.id];

    switch (fix.kind) {
      case 'volume':
      case 'mute': {
        const g = fix.kind === 'mute' ? 0 : dbToGain(fix.gainDb ?? 0);
        for (const ch of channels) {
          for (let k = 0; k < len; k += 1) {
            const w = edgeWeight(k, len, f);
            ch[a + k]! *= 1 + w * (g - 1);
          }
        }
        break;
      }
      case 'version':
      case 'clean': {
        if (!input) break;
        channels.forEach((ch, c) => {
          const alt = input[c] ?? input[0]!;
          for (let k = 0; k < len; k += 1) {
            const w = edgeWeight(k, len, f);
            ch[a + k] = ch[a + k]! * (1 - w) + (alt[k] ?? 0) * w;
          }
        });
        break;
      }
      case 'guide': {
        if (!input) break;
        const g = dbToGain(fix.gainDb ?? -12);
        channels.forEach((ch, c) => {
          const voice = input[c] ?? input[0]!;
          for (let k = 0; k < len; k += 1) ch[a + k]! += (voice[k] ?? 0) * g * edgeWeight(k, len, f);
        });
        break;
      }
    }
  }
  return channels;
}

export function describeFix(fix: PortionFix): string {
  switch (fix.kind) {
    case 'volume':
      return `Volume ${fix.gainDb! > 0 ? '+' : ''}${fix.gainDb} dB`;
    case 'mute':
      return 'Muted';
    case 'version':
      return fix.version === 'original' ? 'Original song here' : `${fix.version === 'ai' ? 'AI' : 'Basic'} karaoke here`;
    case 'clean':
      return 'Extra voice removal';
    case 'guide':
      return `Voice brought back (${fix.gainDb} dB)`;
  }
}

let counter = 0;
export function newFixId(): string {
  counter += 1;
  return `fix-${Date.now().toString(36)}-${counter}`;
}
