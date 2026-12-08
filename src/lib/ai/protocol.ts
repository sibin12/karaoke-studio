import type { SeparationModel } from './model';

export type Backend = 'webgpu' | 'wasm';

export type SeparatorRequest =
  /** runtimeBase: optional override for where ONNX Runtime's .wasm lives ('' = bundled). */
  | { type: 'prepare'; model: SeparationModel; runtimeBase: string; preferGpu: boolean }
  /** pauseMs: rest between pieces so a phone's screen can keep updating. */
  | { type: 'separate'; left: Float32Array; right: Float32Array; sampleRate: number; pauseMs: number }
  | { type: 'dispose' };

export type SeparatorEvent =
  | { type: 'download'; loaded: number; total: number; fromCache: boolean }
  | { type: 'stage'; stage: 'verifying' | 'loading' | 'testing'; backend?: Backend }
  | {
      type: 'ready';
      backend: Backend;
      /** Time for one full chunk (STFT + model + iSTFT), steady state. */
      chunkMs: number;
      /** Why the GPU wasn't used, if we fell back to the processor. */
      fallbackReason: string | null;
      fromCache: boolean;
    }
  | { type: 'progress'; done: number; total: number }
  | { type: 'result'; instrumental: [Float32Array, Float32Array]; vocals: [Float32Array, Float32Array] }
  | { type: 'error'; stage: 'download' | 'load' | 'test' | 'separate'; message: string };
