/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web';
import { ChunkAssembler, planChunks, readChunk } from './chunking';
import { chunkSamples, chunkTrim, CROSSFADE_SAMPLES, type SeparationModel } from './model';
import type { Backend, ModelManifest, ModelVariant, SeparatorEvent, SeparatorRequest } from './protocol';
import { Stft } from './stft';

/**
 * Runs the separation model locally with ONNX Runtime Web. Audio never
 * leaves the device; the only network requests are the one-time model
 * downloads (same site), kept in the browser's Cache Storage.
 *
 * The model is split into ~21 pieces (scripts/build-model.py). Running one
 * piece at a time, and waiting for the graphics chip to finish each one,
 * leaves gaps in which the screen can redraw — on phones the GPU that runs
 * the AI is also the one that draws the screen.
 */
const ctx = self as unknown as DedicatedWorkerGlobalScope;
const CACHE_NAME = 'karaoke-studio-models-v2';

// Minimal WebGPU shapes (the project doesn't pull in @webgpu/types).
interface GpuAdapterLike {
  features: { has(name: string): boolean };
  limits: Record<string, number>;
  requestDevice(desc: { requiredFeatures?: string[]; requiredLimits?: Record<string, number> }): Promise<GpuDeviceLike>;
}
interface GpuDeviceLike {
  queue: { onSubmittedWorkDone(): Promise<void> };
  destroy(): void;
}

interface Piece {
  session: ort.InferenceSession;
  inputs: string[];
  outputs: string[];
}

let pieces: Piece[] = [];
/** One-number model run after each piece to make the GPU finish its queued work. */
let flushSession: ort.InferenceSession | null = null;
const flushInput = new Float32Array([1]);
let manifest: ModelManifest | null = null;
let model: SeparationModel | null = null;
let stft: Stft | null = null;
let backend: Backend = 'wasm';
let device: GpuDeviceLike | null = null;
/** Index of the last piece that reads each tensor, so it can be freed right after. */
let lastUse = new Map<string, number>();
/** Rest after each piece, so the screen can redraw (phones). */
let pieceGapMs = 0;
/** Longest single piece in the last run, in ms (how long the screen may have waited). */
let longestPieceMs = 0;
/** Per-piece times of the most recent chunk (diagnostics). */
let stepTimes: number[] = [];
let manifestBase = '';

function emit(ev: SeparatorEvent, transfer: Transferable[] = []) {
  ctx.postMessage(ev, transfer);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

ctx.onmessage = async (e: MessageEvent<SeparatorRequest>) => {
  const req = e.data;
  if (req.type === 'prepare') await prepare(req);
  else if (req.type === 'separate') {
    pieceGapMs = req.pieceGapMs;
    await separate(req.left, req.right, req.sampleRate, req.pauseMs);
  }
  else if (req.type === 'dispose') await releaseAll();
};

async function releaseAll() {
  for (const p of pieces) await p.session.release().catch(() => undefined);
  pieces = [];
  await flushSession?.release().catch(() => undefined);
  flushSession = null;
}

// ---------- model download + cache ----------

async function loadVariant(base: string, variant: ModelVariant): Promise<{ files: Uint8Array<ArrayBuffer>[]; fromCache: boolean }> {
  // Free the space used by the older single-file model, if any.
  await caches?.delete('karaoke-studio-models-v1').catch(() => false);
  const cache = typeof caches === 'object' ? await caches.open(CACHE_NAME).catch(() => null) : null;
  const total = variant.bytes;
  let loaded = 0;
  let downloaded = false;
  let lastEmit = 0;
  const files: Uint8Array<ArrayBuffer>[] = [];

  for (const piece of variant.pieces) {
    const url = new URL(piece.file, base).href;
    let bytes: Uint8Array<ArrayBuffer> | null = null;
    const hit = await cache?.match(url);
    if (hit) {
      const b = new Uint8Array(await hit.arrayBuffer());
      if (b.byteLength === piece.bytes) bytes = b;
      else await cache?.delete(url);
    }
    if (!bytes) {
      downloaded = true;
      const res = await fetch(url, { credentials: 'omit' });
      if (!res.ok || !res.body) throw new Error(`Model download failed (HTTP ${res.status}).`);
      bytes = new Uint8Array(piece.bytes);
      const reader = res.body.getReader();
      let off = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (off + value.byteLength > bytes.byteLength) throw new Error('Model download is larger than expected.');
        bytes.set(value, off);
        off += value.byteLength;
        const now = performance.now();
        if (now - lastEmit > 100) {
          emit({ type: 'download', loaded: loaded + off, total, fromCache: false });
          lastEmit = now;
        }
      }
      if (off !== piece.bytes) throw new Error('Model download was incomplete.');
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      if (digest !== piece.sha256) throw new Error('A downloaded model file failed its integrity check and was discarded.');
      await cache
        ?.put(url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } }))
        .catch(() => undefined); // storage full: still usable this session
    }
    loaded += piece.bytes;
    files.push(bytes);
    emit({ type: 'download', loaded, total, fromCache: !downloaded });
  }
  return { files, fromCache: !downloaded };
}

// ---------- WebGPU device ----------

/**
 * Create the GPU device ourselves: we need it to wait for the GPU between
 * pieces, the half-precision feature, and buffer limits big enough for the
 * model's largest tensors (~223 MB, above WebGPU's 128 MB default).
 */
async function createGpuDevice(): Promise<{ device: GpuDeviceLike; f16: boolean } | null> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(o?: object): Promise<GpuAdapterLike | null> } }).gpu;
  if (!gpu) return null;
  const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return null;
  const f16 = adapter.features.has('shader-f16');
  const requiredFeatures = ['shader-f16', 'subgroups', 'timestamp-query'].filter((f) => adapter.features.has(f));
  const requiredLimits: Record<string, number> = {};
  for (const key of [
    'maxBufferSize',
    'maxStorageBufferBindingSize',
    'maxComputeWorkgroupStorageSize',
    'maxComputeInvocationsPerWorkgroup',
    'maxComputeWorkgroupSizeX',
    'maxComputeWorkgroupSizeY',
    'maxComputeWorkgroupSizeZ',
    'maxComputeWorkgroupsPerDimension',
  ]) {
    const v = adapter.limits[key];
    if (typeof v === 'number') requiredLimits[key] = v;
  }
  const dev = await adapter.requestDevice({ requiredFeatures, requiredLimits });
  return { device: dev, f16 };
}

// ---------- inference ----------

async function createPieces(files: Uint8Array<ArrayBuffer>[], variant: ModelVariant, be: Backend) {
  await releaseAll();
  const out: Piece[] = [];
  for (const [i, bytes] of files.entries()) {
    const info = variant.pieces[i]!;
    const last = i === files.length - 1;
    const session = await ort.InferenceSession.create(bytes, {
      executionProviders: [be],
      graphOptimizationLevel: 'all',
      freeDimensionOverrides: { batch_size: 1 },
      // Keep values between pieces on the GPU; only the final output comes back.
      ...(be === 'webgpu' && !last ? { preferredOutputLocation: 'gpu-buffer' as const } : {}),
    });
    out.push({ session, inputs: info.inputs, outputs: info.outputs });
  }
  pieces = out;
  if (be === 'webgpu' && manifestBase) {
    const res = await fetch(new URL(manifest!.flush, manifestBase).href, { credentials: 'omit' });
    flushSession = await ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), { executionProviders: ['webgpu'] });
  }
  lastUse = new Map();
  pieces.forEach((p, i) => p.inputs.forEach((name) => lastUse.set(name, i)));
}

/** Run all pieces for one input tensor, resting between pieces. */
async function runPieces(input: ort.Tensor): Promise<Float32Array> {
  const m = manifest!;
  const values = new Map<string, ort.Tensor>([[m.input, input]]);
  stepTimes = [];
  for (const [i, piece] of pieces.entries()) {
    const t0 = performance.now();
    const feeds: Record<string, ort.Tensor> = {};
    for (const name of piece.inputs) {
      const v = values.get(name);
      if (!v) throw new Error(`Missing model value ${name}`);
      feeds[name] = v;
    }
    const res = await piece.session.run(feeds);
    for (const name of piece.outputs) values.set(name, res[name]!);
    // Free everything this piece was the last to read.
    for (const name of piece.inputs) {
      if (lastUse.get(name) === i && name !== m.input) {
        values.get(name)?.dispose();
        values.delete(name);
      }
    }
    // ONNX Runtime only submits GPU work in batches of 16 operations, so the
    // tail of each piece would otherwise wait and pile up. Reading back one
    // number submits everything queued and waits until the GPU has finished.
    if (flushSession) {
      const r = await flushSession.run({ x: new ort.Tensor('float32', flushInput, [1]) });
      r.y?.dispose();
    } else if (device) await device.queue.onSubmittedWorkDone();
    stepTimes.push(performance.now() - t0);
    longestPieceMs = Math.max(longestPieceMs, performance.now() - t0);
    if (pieceGapMs > 0) await sleep(pieceGapMs);
  }
  const out = values.get(m.output);
  if (!out) throw new Error('Model produced no output');
  const data = (await out.getData()) as Float32Array;
  values.forEach((v) => v.dispose());
  return data;
}

/** STFT → model → iSTFT for one chunk of stereo audio. */
async function runChunk(left: Float32Array, right: Float32Array): Promise<[Float32Array, Float32Array]> {
  const m = model!;
  const s = stft!;
  const spec = s.forward(left, right, m.dimF);
  if (spec.frames !== m.dimT) throw new Error(`Unexpected frame count ${spec.frames}`);
  const plane = m.dimF * m.dimT;
  const input = new Float32Array(4 * plane);
  // Layout [1, 4, dimF, dimT] with channels [L.re, L.im, R.re, R.im].
  for (let t = 0; t < m.dimT; t += 1) {
    for (let f = 0; f < m.dimF; f += 1) {
      const src = t * m.dimF + f;
      const dst = f * m.dimT + t;
      input[dst] = spec.lRe[src]!;
      input[plane + dst] = spec.lIm[src]!;
      input[2 * plane + dst] = spec.rRe[src]!;
      input[3 * plane + dst] = spec.rIm[src]!;
    }
  }
  const tensor = new ort.Tensor('float32', input, [1, 4, m.dimF, m.dimT]);
  const data = await runPieces(tensor);
  tensor.dispose();

  for (let t = 0; t < m.dimT; t += 1) {
    for (let f = 0; f < m.dimF; f += 1) {
      const dst = t * m.dimF + f;
      const src = f * m.dimT + t;
      spec.lRe[dst] = data[src]!;
      spec.lIm[dst] = data[plane + src]!;
      spec.rRe[dst] = data[2 * plane + src]!;
      spec.rIm[dst] = data[3 * plane + src]!;
    }
  }
  return s.inverse(spec, left.length);
}

/** A short, deterministic stereo "mix" used for the capability test. */
function testSignal(n: number, sr: number): [Float32Array, Float32Array] {
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  let seed = 1;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    const voice = 0.25 * Math.sin(2 * Math.PI * 330 * t * (1 + 0.01 * Math.sin(2 * Math.PI * 5 * t)));
    const bass = 0.2 * Math.sin(2 * Math.PI * 82 * t);
    const noise = 0.02 * rand();
    l[i] = voice + bass + noise + 0.1 * Math.sin(2 * Math.PI * 1200 * t);
    r[i] = voice + bass + noise * 0.5;
  }
  return [l, r];
}

function checkOutput(out: Float32Array[], inp: Float32Array[]): string | null {
  let eo = 0;
  let ei = 0;
  for (let c = 0; c < out.length; c += 1) {
    for (let i = 0; i < out[c]!.length; i += 1) {
      const v = out[c]![i]!;
      if (!Number.isFinite(v)) return 'the model produced invalid numbers';
      eo += v * v;
      ei += inp[c]![i]! ** 2;
    }
  }
  if (eo / Math.max(ei, 1e-12) > 100) return 'the model output was implausibly loud';
  return null;
}

/** Load a variant on a backend and time a real test chunk. Throws on failure. */
async function tryBackend(base: string, variantName: 'fp16' | 'fp32', be: Backend) {
  const variant = manifest!.variants[variantName];
  const { files, fromCache } = await loadVariant(base, variant);
  emit({ type: 'stage', stage: 'loading', backend: be });
  await createPieces(files, variant, be);
  emit({ type: 'stage', stage: 'testing', backend: be });
  const [l, r] = testSignal(chunkSamples(model!), model!.sampleRate);
  longestPieceMs = 0;
  let t0 = performance.now();
  const out = await runChunk(l, r);
  let ms = performance.now() - t0;
  const problem = checkOutput(out, [l, r]);
  if (problem) throw new Error(problem);
  if (be === 'webgpu') {
    // The first GPU run includes shader compilation; time a second one.
    longestPieceMs = 0;
    t0 = performance.now();
    await runChunk(l, r);
    ms = performance.now() - t0;
  }
  return { ms, fromCache, variant: variantName, longest: longestPieceMs };
}

async function prepare(req: Extract<SeparatorRequest, { type: 'prepare' }>) {
  model = req.model;
  stft = new Stft(model.nFft, model.hop);
  pieceGapMs = 0; // the device test measures full speed; rests are added per run
  if (req.runtimeBase) ort.env.wasm.wasmPaths = req.runtimeBase;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  ort.env.logLevel = 'error';

  try {
    const res = await fetch(req.manifestUrl, { credentials: 'omit' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    manifest = (await res.json()) as ModelManifest;
  } catch (err) {
    emit({ type: 'error', stage: 'download', message: `Couldn’t load the AI model list (${(err as Error).message}).` });
    return;
  }
  const base = new URL('.', req.manifestUrl).href;
  manifestBase = base;

  let fallbackReason: string | null = null;
  if (req.preferGpu) {
    try {
      const gpu = await createGpuDevice();
      if (!gpu) throw new Error('WebGPU is not available in this browser.');
      device = gpu.device;
      ort.env.webgpu.device = gpu.device as unknown as typeof ort.env.webgpu.device extends Promise<infer D> ? D : never;
      backend = 'webgpu';
      const r = await tryBackend(base, gpu.f16 ? 'fp16' : 'fp32', 'webgpu');
      emit({ type: 'ready', backend, chunkMs: r.ms, steps: pieces.length, fallbackReason: null, fromCache: r.fromCache, variant: r.variant, longestStepMs: r.longest, stepMs: stepTimes.map(Math.round) });
      return;
    } catch (err) {
      fallbackReason = `GPU: ${(err as Error).message}`;
      await releaseAll();
      device?.destroy();
      device = null;
    }
  }

  try {
    backend = 'wasm';
    const r = await tryBackend(base, 'fp32', 'wasm');
    emit({ type: 'ready', backend, chunkMs: r.ms, steps: pieces.length, fallbackReason, fromCache: r.fromCache, variant: r.variant, longestStepMs: r.longest, stepMs: stepTimes.map(Math.round) });
  } catch (err) {
    await releaseAll();
    const msg = (err as Error).message || String(err);
    const memory = /memory|alloc|OOM/i.test(msg);
    emit({
      type: 'error',
      stage: /download|integrity|HTTP/i.test(msg) ? 'download' : memory ? 'load' : 'test',
      message: memory ? `Not enough memory to run the AI model (${msg}).` : /download|integrity|HTTP/i.test(msg) ? msg : `The AI test failed: ${msg}`,
    });
  }
}

async function separate(left: Float32Array, right: Float32Array, sampleRate: number, pauseMs = 0) {
  const m = model;
  if (!pieces.length || !m) {
    emit({ type: 'error', stage: 'separate', message: 'The AI model is not loaded.' });
    return;
  }
  if (sampleRate !== m.sampleRate) {
    emit({ type: 'error', stage: 'separate', message: `Audio must be ${m.sampleRate} Hz (got ${sampleRate}).` });
    return;
  }
  try {
    const plan = planChunks(left.length, chunkSamples(m), chunkTrim(m), CROSSFADE_SAMPLES);
    const asm = new ChunkAssembler(plan, 2);
    longestPieceMs = 0;
    emit({ type: 'progress', done: 0, total: plan.starts.length });
    for (let i = 0; i < plan.starts.length; i += 1) {
      const out = await runChunk(readChunk(plan, left, i), readChunk(plan, right, i));
      asm.add(i, out);
      emit({ type: 'progress', done: i + 1, total: plan.starts.length, longestStepMs: longestPieceMs });
      if (pauseMs > 0) await sleep(pauseMs);
    }
    const [il, ir] = asm.finish() as [Float32Array, Float32Array];
    // UVR scales the model's stem by a per-model compensation factor.
    const vl = new Float32Array(left.length);
    const vr = new Float32Array(left.length);
    for (let i = 0; i < left.length; i += 1) {
      il[i]! *= m.compensate;
      ir[i]! *= m.compensate;
      vl[i] = left[i]! - il[i]!;
      vr[i] = right[i]! - ir[i]!;
    }
    // Never hand back samples past full scale: a hot master (or the model)
    // can overshoot slightly, and a WAV export would hard-clip those samples.
    for (const pair of [[il, ir], [vl, vr]] as const) {
      let p = 0;
      for (const ch of pair) for (let i = 0; i < ch.length; i += 1) p = Math.max(p, Math.abs(ch[i]!));
      if (p > 0.999) {
        const g = 0.999 / p;
        for (const ch of pair) for (let i = 0; i < ch.length; i += 1) ch[i]! *= g;
      }
    }
    const [instrumental, vocals]: [[Float32Array, Float32Array], [Float32Array, Float32Array]] =
      m.primary === 'instrumental' ? [[il, ir], [vl, vr]] : [[vl, vr], [il, ir]];
    emit({ type: 'result', instrumental, vocals }, [il.buffer, ir.buffer, vl.buffer, vr.buffer]);
  } catch (err) {
    emit({ type: 'error', stage: 'separate', message: `AI processing failed: ${(err as Error).message}` });
  }
}
