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
      chunkMs: number;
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
 * On phones the GPU running the AI also draws the screen. The model runs in
 * ~21 small steps; resting after each step lets the screen redraw.
 */
const PHONE_STEP_GAP_MS = 32;
/** Extra rest between song chunks on phones. */
const PHONE_CHUNK_PAUSE_MS = 100;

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
      }, { pieceGapMs: env?.isMobile ? PHONE_STEP_GAP_MS : 0 });
      const estimateSec = estimateSeconds(durationSec, r.chunkMs);
      const ready = {
        step: 'ready' as const,
        performance: classify(estimateSec, durationSec),
        backend: r.backend,
        chunkMs: r.chunkMs,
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
  }, [precheck, env]);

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
          env?.isMobile ? PHONE_CHUNK_PAUSE_MS : 0,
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
    [prepare, precheck, env],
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

  return { status, env, prepare, run, cancel, reset };
}

export type AiKaraoke = ReturnType<typeof useAiKaraoke>;
