import { MDX_INST_HQ4, type SeparationModel } from './model';
import type { Backend, SeparatorEvent } from './protocol';

export interface PrepareResult {
  backend: Backend;
  chunkMs: number;
  fallbackReason: string | null;
  fromCache: boolean;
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
  prepare(onEvent: (ev: SeparatorEvent) => void, preferGpu = true): Promise<PrepareResult> {
    this.ready = null;
    const worker = this.spawn();
    const runtimeBase = '';
    return this.request<PrepareResult>(worker, { type: 'prepare', model: this.model, runtimeBase, preferGpu }, [], (ev, resolve) => {
      onEvent(ev);
      if (ev.type === 'ready') {
        this.ready = { backend: ev.backend, chunkMs: ev.chunkMs, fallbackReason: ev.fallbackReason, fromCache: ev.fromCache };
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
    pauseMs = 0,
  ): Promise<{ instrumental: [Float32Array, Float32Array]; vocals: [Float32Array, Float32Array] }> {
    if (!this.worker || !this.ready) return Promise.reject(new Error('The AI model is not ready.'));
    const l = left.slice();
    const r = right.slice();
    return this.request(this.worker, { type: 'separate', left: l, right: r, sampleRate, pauseMs }, [l.buffer, r.buffer], (ev, resolve) => {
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

/** Is the model already stored in this browser? (No download.) */
export async function isModelCached(model: SeparationModel = MDX_INST_HQ4): Promise<boolean> {
  try {
    const cache = await caches.open('karaoke-studio-models-v1');
    return (await cache.match(model.url)) !== undefined;
  } catch {
    return false;
  }
}

export async function forgetModel(model: SeparationModel = MDX_INST_HQ4): Promise<void> {
  try {
    const cache = await caches.open('karaoke-studio-models-v1');
    await cache.delete(model.url);
  } catch {
    // nothing stored
  }
}

/** How long a song will take, from the measured per-chunk time. */
export function estimateSeconds(durationSec: number, chunkMs: number, model: SeparationModel = MDX_INST_HQ4): number {
  const keep = model.hop * (model.dimT - 1) - model.nFft;
  const stride = keep - 16384;
  const samples = durationSec * model.sampleRate;
  const chunks = samples <= keep ? 1 : 1 + Math.ceil((samples - keep) / stride);
  return (chunks * chunkMs) / 1000;
}
