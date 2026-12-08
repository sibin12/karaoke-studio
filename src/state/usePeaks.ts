import { useEffect, useState } from 'react';
import type { Peaks } from '../lib/media/peaks';
import { peaksInWorker } from '../lib/workers/dspClient';

const cache = new WeakMap<AudioBuffer, Peaks>();
const BUCKETS = 4000;

/** Waveform peaks for any AudioBuffer, computed once in the worker. */
export function usePeaks(buffer: AudioBuffer | null | undefined): Peaks | null {
  const [peaks, setPeaks] = useState<Peaks | null>(() => (buffer ? cache.get(buffer) ?? null : null));
  useEffect(() => {
    if (!buffer) {
      setPeaks(null);
      return;
    }
    const hit = cache.get(buffer);
    if (hit) {
      setPeaks(hit);
      return;
    }
    let live = true;
    setPeaks(null);
    peaksInWorker(buffer, BUCKETS)
      .then((p) => {
        cache.set(buffer, p);
        if (live) setPeaks(p);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [buffer]);
  return peaks;
}

/** Let callers seed the cache (e.g. the original track's peaks already computed on import). */
export function primePeaks(buffer: AudioBuffer, peaks: Peaks): void {
  cache.set(buffer, peaks);
}
