import type { SeparationModel } from './model';

export type Backend = 'webgpu' | 'wasm';

/** One piece of the split model (see scripts/build-model.py). */
export interface ModelPiece {
  file: string;
  bytes: number;
  sha256: string;
  inputs: string[];
  outputs: string[];
  gflop: number;
}

export interface ModelVariant {
  pieces: ModelPiece[];
  bytes: number;
}

/** public/models/<model>/manifest.json */
export interface ModelManifest {
  model: string;
  input: string;
  output: string;
  /** Tiny model used to make the GPU finish queued work between pieces. */
  flush: string;
  variants: { fp32: ModelVariant; fp16: ModelVariant };
}

export type SeparatorRequest =
  | {
      type: 'prepare';
      model: SeparationModel;
      /** Absolute URL of the model's manifest.json (same site). */
      manifestUrl: string;
      /** Optional override for where ONNX Runtime's .wasm lives ('' = bundled). */
      runtimeBase: string;
      preferGpu: boolean;
    }
  /**
   * pieceGapMs: rest after each of the model's steps so the screen can redraw;
   * pauseMs: extra rest between song chunks. Both 0 = full speed.
   */
  | { type: 'separate'; left: Float32Array; right: Float32Array; sampleRate: number; pauseMs: number; pieceGapMs: number }
  | { type: 'dispose' };

export type SeparatorEvent =
  | { type: 'download'; loaded: number; total: number; fromCache: boolean }
  | { type: 'stage'; stage: 'verifying' | 'loading' | 'testing'; backend?: Backend }
  | {
      type: 'ready';
      backend: Backend;
      /** Time for one full chunk (STFT + model + iSTFT), steady state, with no rests. */
      chunkMs: number;
      /** Number of model steps per chunk (for estimating time with rests). */
      steps: number;
      /** Why the GPU wasn't used, if we fell back to the processor. */
      fallbackReason: string | null;
      fromCache: boolean;
      variant: 'fp16' | 'fp32';
      /** Longest single model step: about how long the screen may wait. */
      longestStepMs: number;
      /** Time of each model step in the test chunk (diagnostics). */
      stepMs: number[];
    }
  | { type: 'progress'; done: number; total: number; longestStepMs?: number }
  | { type: 'result'; instrumental: [Float32Array, Float32Array]; vocals: [Float32Array, Float32Array] }
  | { type: 'error'; stage: 'download' | 'load' | 'test' | 'separate'; message: string };
