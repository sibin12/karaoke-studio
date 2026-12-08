export interface Peaks {
  /** Per-bucket minimum sample (≤ 0) over all channels. */
  min: Float32Array;
  /** Per-bucket maximum sample (≥ 0) over all channels. */
  max: Float32Array;
  /** Seconds of audio each bucket covers. */
  bucketDuration: number;
}

/**
 * Reduce PCM to `buckets` min/max pairs for drawing a waveform.
 * Extremes are taken over every channel (not a mix-down), so hard-panned
 * or out-of-phase content — like Basic Karaoke output — still shows up.
 */
export function computePeaks(
  channels: readonly Float32Array[],
  sampleRate: number,
  buckets: number,
): Peaks {
  const frames = channels[0]?.length ?? 0;
  const count = Math.max(1, Math.floor(buckets));
  const min = new Float32Array(count);
  const max = new Float32Array(count);
  if (frames === 0 || channels.length === 0) {
    return { min, max, bucketDuration: 0 };
  }
  const perBucket = frames / count;

  for (let b = 0; b < count; b += 1) {
    const start = Math.floor(b * perBucket);
    const end = Math.max(start + 1, Math.min(frames, Math.floor((b + 1) * perBucket)));
    let lo = 0;
    let hi = 0;
    for (const ch of channels) {
      for (let i = start; i < end; i += 1) {
        const v = ch[i]!;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    min[b] = lo;
    max[b] = hi;
  }
  return { min, max, bucketDuration: perBucket / sampleRate };
}
