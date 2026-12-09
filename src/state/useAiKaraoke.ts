import { useCallback, useEffect, useRef, useState } from 'react';
import { inspectEnvironment, modelVariantFor, type EnvironmentReport } from '../lib/ai/capability';
import { MDX_INST_HQ4 } from '../lib/ai/model';
import type { Backend } from '../lib/ai/protocol';
import { estimateSeconds, isModelCached, Separator, SeparatorCancelledError } from '../lib/ai/separatorClient';
import { toAudioBuffer } from '../lib/workers/dspClient';

/**
 * The AI karaoke state machine. AI is only ever called "ready" after the
 * model has really been loaded and a test chunk has produced valid audio on
 * this device.
 */
export type AiStatus =
  | { step: 'checking' }
  | { step: 'unavailable'; reasons: string[] }
  | { step: 'possible'; cached: boolean; warnings: string[] }
  | { step: 'downloading'; loaded: number; total: number }
  | { step: 'testing'; detail: string }
  | {
      step: 'ready';
      performance: 'good' | 'reduced';
      backend: Backend;
      /** Full-speed time per chunk (no rests), measured by the device test. */
      chunkMs: number;
      /** Model steps per chunk (rests are added after each). */
      steps: number;
      /** Estimate for this song with the rest settings in force when it was measured. */
      estimateSec: number;
      fallbackReason: string | null;
    }
  | { step: 'processing'; done: number; total: number; startedAt: number; backend: Backend }
  | { step: 'completed'; seconds: number; backend: Backend }
  | { step: 'failed'; message: string; canRetry: boolean };

export interface AiResult {
  instrumental: AudioBuffer;
  vocals: AudioBuffer;
  backend: Backend;
}

/**
 * Smoothness levels: rests between the model's ~21 steps (and between song
 * chunks). On phones the GPU running the AI also draws the screen, and these
 * gaps are when it gets to redraw. Higher = smoother device, longer job.
 */
export interface Rests {
  pieceGapMs: number;
  pauseMs: number;
}
export const SMOOTH_LEVELS: Rests[] = [
  { pieceGapMs: 0, pauseMs: 0 }, // 0: fastest
  { pieceGapMs: 32, pauseMs: 100 },
  { pieceGapMs: 64, pauseMs: 150 },
  { pieceGapMs: 100, pauseMs: 250 }, // 3: default on phones
  { pieceGapMs: 150, pauseMs: 300 },
  { pieceGapMs: 250, pauseMs: 400 }, // 5: smoothest
];
export const MAX_SMOOTH = SMOOTH_LEVELS.length - 1;
/** Used on phones until the device test has measured the real step time. */
export const PHONE_DEFAULT_SMOOTH = 1;

/**
 * The lowest smoothness a device needs, from the longest single AI step the
 * device test measured: short steps barely block the screen, long ones need
 * longer breaks for it to catch up. Computers never need breaks.
 */
export function recommendedSmoothness(isMobile: boolean, longestStepMs: number | null): number {
  if (!isMobile) return 0;
  if (longestStepMs === null) return PHONE_DEFAULT_SMOOTH;
  if (longestStepMs <= 60) return 1;
  if (longestStepMs <= 150) return 2;
  return 3;
}

export function restsFor(level: number): Rests {
  return SMOOTH_LEVELS[Math.max(0, Math.min(MAX_SMOOTH, Math.round(level)))]!;
}

// v2: earlier versions defaulted phones to level 3; start fresh with the automatic choice.
const SMOOTH_KEY = 'karaoke-studio:smooth-level-v2';
function readSmooth(): number | null {
  try {
    const v = localStorage.getItem(SMOOTH_KEY);
    const n = v === null ? NaN : Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.min(MAX_SMOOTH, n)) : null;
  } catch {
    return null;
  }
}

interface WakeLockLike {
  release(): Promise<void>;
}

/** Keep the screen on while AI runs: a sleeping phone pauses or kills the tab. */
async function keepScreenOn(): Promise<WakeLockLike | null> {
  try {
    const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockLike> } }).wakeLock;
    return wl ? await wl.request('screen') : null;
  } catch {
    return null; // not supported or not allowed; processing still works
  }
}

/** A song takes "reduced performance" when processing is slower than this. */
function classify(estimateSec: number, durationSec: number): 'good' | 'reduced' {
  return estimateSec <= Math.max(90, durationSec * 1.2) ? 'good' : 'reduced';
}

export function useAiKaraoke() {
  const [status, setStatus] = useState<AiStatus>({ step: 'checking' });
  const [env, setEnv] = useState<EnvironmentReport | null>(null);
  const sep = useRef<Separator | null>(null);
  const lastReady = useRef<Extract<AiStatus, { step: 'ready' }> | null>(null);
  /** User's choice; null = automatic (the lowest level this device needs). */
  const [smoothChoice, setSmoothChoice] = useState<number | null>(readSmooth);
  const [longestStepMs, setLongestStepMs] = useState<number | null>(null);
  const recommendedSmooth = recommendedSmoothness(env?.isMobile ?? false, longestStepMs);
  const smoothLevel = smoothChoice ?? recommendedSmooth;
  const rests = restsFor(smoothLevel);
  const restsRef = useRef(rests);
  restsRef.current = rests;
  const smoothChoiceRef = useRef(smoothChoice);
  smoothChoiceRef.current = smoothChoice;
  const envRef = useRef(env);
  envRef.current = env;

  /** Pass null to go back to the automatic choice. */
  const setSmoothLevel = useCallback((level: number | null) => {
    setSmoothChoice(level);
    try {
      if (level === null) localStorage.removeItem(SMOOTH_KEY);
      else localStorage.setItem(SMOOTH_KEY, String(level));
    } catch {
      // private mode: the choice lasts for this visit only
    }
  }, []);

  /** Time for a song of this length on this device, with the current rest settings. */
  const estimate = useCallback(
    (durationSec: number, r: Rests = restsRef.current) => {
      const ready = lastReady.current;
      if (!ready) return null;
      const seconds = estimateSeconds(durationSec, ready.chunkMs, { steps: ready.steps, ...r });
      return { seconds, performance: classify(seconds, durationSec) };
    },
    [],
  );

  const precheck = useCallback(async () => {
    setStatus({ step: 'checking' });
    const report = await inspectEnvironment(MDX_INST_HQ4.bytes);
    setEnv(report);
    if (report.blockers.length) {
      setStatus({ step: 'unavailable', reasons: report.blockers });
      return;
    }
    setStatus({ step: 'possible', cached: await isModelCached(modelVariantFor(report)), warnings: report.warnings });
  }, []);

  useEffect(() => {
    void precheck();
    return () => sep.current?.dispose();
  }, [precheck]);

  /** Download/load the model and run the real test inference. */
  const prepare = useCallback(async (durationSec: number) => {
    sep.current?.dispose();
    const s = new Separator();
    sep.current = s;
    try {
      const r = await s.prepare((ev) => {
        if (ev.type === 'download' && !ev.fromCache) setStatus({ step: 'downloading', loaded: ev.loaded, total: ev.total });
        else if (ev.type === 'stage') {
          const where = ev.backend === 'webgpu' ? 'graphics chip' : ev.backend === 'wasm' ? 'processor' : '';
          const detail =
            ev.stage === 'verifying' ? 'Checking the download…'
              : ev.stage === 'loading' ? `Loading the AI model${where ? ` on your ${where}` : ''}…`
                : `Running a quick test${where ? ` on your ${where}` : ''}…`;
          setStatus({ step: 'testing', detail });
        }
      });
      setLongestStepMs(r.longestStepMs);
      // If the user hasn't chosen a level, use the one this device needs.
      const rests = smoothChoiceRef.current === null
        ? restsFor(recommendedSmoothness(envRef.current?.isMobile ?? false, r.longestStepMs))
        : restsRef.current;
      restsRef.current = rests;
      const estimateSec = estimateSeconds(durationSec, r.chunkMs, { steps: r.steps, ...rests });
      const ready = {
        step: 'ready' as const,
        performance: classify(estimateSec, durationSec),
        backend: r.backend,
        chunkMs: r.chunkMs,
        steps: r.steps,
        estimateSec,
        fallbackReason: r.fallbackReason,
      };
      lastReady.current = ready;
      setStatus(ready);
      return ready;
    } catch (err) {
      if (err instanceof SeparatorCancelledError) {
        void precheck();
        return null;
      }
      s.dispose();
      sep.current = null;
      setStatus({ step: 'failed', message: (err as Error).message, canRetry: true });
      return null;
    }
  }, [precheck]);

  /** Separate a song. Prepares first if needed. Returns null when cancelled or failed. */
  const run = useCallback(
    async (buffer: AudioBuffer): Promise<AiResult | null> => {
      let ready = sep.current?.isReady ? lastReady.current : null;
      if (!ready) ready = await prepare(buffer.duration);
      const s = sep.current;
      if (!ready || !s) return null;

      const left = buffer.getChannelData(0);
      const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
      const startedAt = performance.now();
      setStatus({ step: 'processing', done: 0, total: 1, startedAt, backend: ready.backend });
      const wakeLock = await keepScreenOn();
      try {
        const out = await s.separate(
          left,
          right,
          buffer.sampleRate,
          (done, total) => setStatus({ step: 'processing', done, total, startedAt, backend: ready.backend }),
          restsRef.current,
        );
        const result: AiResult = {
          instrumental: toAudioBuffer(out.instrumental, buffer.sampleRate),
          vocals: toAudioBuffer(out.vocals, buffer.sampleRate),
          backend: ready.backend,
        };
        // Free the model's memory (≈1 GB). It reloads from the browser cache if needed again.
        s.dispose();
        sep.current = null;
        setStatus({ step: 'completed', seconds: (performance.now() - startedAt) / 1000, backend: ready.backend });
        return result;
      } catch (err) {
        if (err instanceof SeparatorCancelledError) {
          void precheck();
          return null;
        }
        s.dispose();
        sep.current = null;
        setStatus({ step: 'failed', message: (err as Error).message, canRetry: true });
        return null;
      } finally {
        void wakeLock?.release().catch(() => undefined);
      }
    },
    [prepare, precheck],
  );

  const cancel = useCallback(() => {
    sep.current?.cancel();
    sep.current = null;
  }, []);

  /** Re-check after a failure, e.g. to try again. */
  const reset = useCallback(() => {
    sep.current?.dispose();
    sep.current = null;
    void precheck();
  }, [precheck]);

  return {
    status, env, prepare, run, cancel, reset, estimate,
    smoothLevel, setSmoothLevel, recommendedSmooth, smoothIsAuto: smoothChoice === null,
  };
}

export type AiKaraoke = ReturnType<typeof useAiKaraoke>;
