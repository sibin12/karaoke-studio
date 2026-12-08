import { MDX_INST_HQ4, type SeparationModel } from './model';
import type { Backend, ModelManifest, SeparatorEvent } from './protocol';

export interface PrepareResult {
  backend: Backend;
  chunkMs: number;
  steps: number;
  fallbackReason: string | null;
  fromCache: boolean;
  variant: 'fp16' | 'fp32';
  longestStepMs: number;
  stepMs: number[];
}

/** Where the split model lives on this site. */
export function manifestUrl(model: SeparationModel = MDX_INST_HQ4): string {
  return new URL(`${import.meta.env.BASE_URL}${model.manifestPath}`, window.location.href).href;
}

export class SeparatorCancelledError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'SeparatorCancelledError';
  }
}

/**
 * Owns the AI worker. Cancelling terminates the worker (the only reliable
 * way to stop WebAssembly mid-inference) and frees all of its memory; the
 * next prepare() reloads the model from the browser cache.
 */
export class Separator {
  readonly model: SeparationModel;
  private worker: Worker | null = null;
  private reject: ((e: Error) => void) | null = null;
  private ready: PrepareResult | null = null;

  constructor(model: SeparationModel = MDX_INST_HQ4) {
    this.model = model;
  }

  get isReady(): PrepareResult | null {
    return this.ready;
  }

  private spawn(): Worker {
    this.worker?.terminate();
    this.worker = new Worker(new URL('./separator.worker.ts', import.meta.url), { type: 'module' });
    return this.worker;
  }

  private request<T>(
    worker: Worker,
    message: unknown,
    transfer: Transferable[],
    onEvent: (ev: SeparatorEvent, resolve: (v: T) => void, reject: (e: Error) => void) => void,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.reject = reject;
      worker.onmessage = (e: MessageEvent<SeparatorEvent>) => {
        if (e.data.type === 'error') {
          this.reject = null;
          reject(new Error(e.data.message));
        } else onEvent(e.data, (v) => { this.reject = null; resolve(v); }, reject);
      };
      worker.onerror = (e) => {
        this.reject = null;
        this.ready = null;
        reject(new Error(e.message ? `AI engine crashed: ${e.message}` : 'The AI engine crashed (often: not enough memory).'));
      };
      worker.postMessage(message, transfer);
    });
  }

  /** Download (or load from cache) the model and run a real test inference. */
  prepare(onEvent: (ev: SeparatorEvent) => void, opts: { preferGpu?: boolean } = {}): Promise<PrepareResult> {
    this.ready = null;
    const worker = this.spawn();
    const message = {
      type: 'prepare',
      model: this.model,
      manifestUrl: manifestUrl(this.model),
      runtimeBase: '',
      preferGpu: opts.preferGpu ?? true,
    };
    return this.request<PrepareResult>(worker, message, [], (ev, resolve) => {
      onEvent(ev);
      if (ev.type === 'ready') {
        this.ready = {
          backend: ev.backend,
          chunkMs: ev.chunkMs,
          steps: ev.steps,
          fallbackReason: ev.fallbackReason,
          fromCache: ev.fromCache,
          variant: ev.variant,
          longestStepMs: ev.longestStepMs,
          stepMs: ev.stepMs,
        };
        resolve(this.ready);
      }
    });
  }

  /** Separate a full song. The worker must be prepared first. */
  separate(
    left: Float32Array,
    right: Float32Array,
    sampleRate: number,
    onProgress: (done: number, total: number) => void,
    rests: { pauseMs?: number; pieceGapMs?: number } = {},
  ): Promise<{ instrumental: [Float32Array, Float32Array]; vocals: [Float32Array, Float32Array] }> {
    if (!this.worker || !this.ready) return Promise.reject(new Error('The AI model is not ready.'));
    const l = left.slice();
    const r = right.slice();
    return this.request(this.worker, { type: 'separate', left: l, right: r, sampleRate, pauseMs: rests.pauseMs ?? 0, pieceGapMs: rests.pieceGapMs ?? 0 }, [l.buffer, r.buffer], (ev, resolve) => {
      if (ev.type === 'progress') onProgress(ev.done, ev.total);
      else if (ev.type === 'result') resolve({ instrumental: ev.instrumental, vocals: ev.vocals });
    });
  }

  /** Stop whatever is running and free the model's memory. */
  cancel(): void {
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
    this.reject?.(new SeparatorCancelledError());
    this.reject = null;
  }

  dispose(): void {
    this.cancel();
  }
}

/** Is the split model (fp16 or fp32 pieces) already stored in this browser? (No large download.) */
export async function isModelCached(variant: 'fp16' | 'fp32', model: SeparationModel = MDX_INST_HQ4): Promise<boolean> {
  try {
    const res = await fetch(manifestUrl(model), { credentials: 'omit' });
    if (!res.ok) return false;
    const manifest = (await res.json()) as ModelManifest;
    const cache = await caches.open('karaoke-studio-models-v2');
    const base = new URL('.', manifestUrl(model)).href;
    for (const p of manifest.variants[variant].pieces) {
      if (!(await cache.match(new URL(p.file, base).href))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function forgetModel(): Promise<void> {
  try {
    await caches.delete('karaoke-studio-models-v2');
    await caches.delete('karaoke-studio-models-v1');
  } catch {
    // nothing stored
  }
}

/** Number of model chunks for a song of this length. */
export function chunkCount(durationSec: number, model: SeparationModel = MDX_INST_HQ4): number {
  const keep = model.hop * (model.dimT - 1) - model.nFft;
  const stride = keep - 16384;
  const samples = durationSec * model.sampleRate;
  return samples <= keep ? 1 : 1 + Math.ceil((samples - keep) / stride);
}

/**
 * How long a song will take, from the measured full-speed time per chunk,
 * plus any rests (per model step and per chunk).
 */
export function estimateSeconds(
  durationSec: number,
  chunkMs: number,
  rests: { steps?: number; pieceGapMs?: number; pauseMs?: number } = {},
  model: SeparationModel = MDX_INST_HQ4,
): number {
  const perChunk = chunkMs + (rests.steps ?? 0) * (rests.pieceGapMs ?? 0) + (rests.pauseMs ?? 0);
  return (chunkCount(durationSec, model) * perChunk) / 1000;
}
