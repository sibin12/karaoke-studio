/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web';
import { ChunkAssembler, planChunks, readChunk } from './chunking';
import { chunkSamples, chunkTrim, CROSSFADE_SAMPLES, type SeparationModel } from './model';
import type { Backend, SeparatorEvent, SeparatorRequest } from './protocol';
import { Stft } from './stft';

/**
 * Runs the separation model locally with ONNX Runtime Web. Audio never
 * leaves the device; the only network request is the one-time model
 * download, which is then kept in the browser's Cache Storage.
 */
const ctx = self as unknown as DedicatedWorkerGlobalScope;
const CACHE_NAME = 'karaoke-studio-models-v1';

let session: ort.InferenceSession | null = null;
let model: SeparationModel | null = null;
let stft: Stft | null = null;

function emit(ev: SeparatorEvent, transfer: Transferable[] = []) {
  ctx.postMessage(ev, transfer);
}

ctx.onmessage = async (e: MessageEvent<SeparatorRequest>) => {
  const req = e.data;
  if (req.type === 'prepare') await prepare(req.model, req.runtimeBase, req.preferGpu);
  else if (req.type === 'separate') await separate(req.left, req.right, req.sampleRate, req.pauseMs);
  else if (req.type === 'dispose') {
    await session?.release().catch(() => undefined);
    session = null;
  }
};

// ---------- model download + cache ----------

async function loadModelBytes(m: SeparationModel): Promise<{ bytes: Uint8Array; fromCache: boolean }> {
  const cache = typeof caches === 'object' ? await caches.open(CACHE_NAME).catch(() => null) : null;
  const cached = await cache?.match(m.url);
  if (cached) {
    const bytes = new Uint8Array(await cached.arrayBuffer());
    emit({ type: 'download', loaded: bytes.byteLength, total: bytes.byteLength, fromCache: true });
    if (bytes.byteLength === m.bytes) return { bytes, fromCache: true };
    await cache?.delete(m.url); // corrupt entry; download again
  }

  const res = await fetch(m.url, { mode: 'cors', credentials: 'omit' });
  if (!res.ok || !res.body) throw new Error(`Model download failed (HTTP ${res.status}).`);
  const total = Number(res.headers.get('content-length')) || m.bytes;
  const bytes = new Uint8Array(total);
  const reader = res.body.getReader();
  let loaded = 0;
  let lastEmit = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.byteLength > bytes.byteLength) throw new Error('Model download is larger than expected.');
    bytes.set(value, loaded);
    loaded += value.byteLength;
    const now = performance.now();
    if (now - lastEmit > 100) {
      emit({ type: 'download', loaded, total, fromCache: false });
      lastEmit = now;
    }
  }
  emit({ type: 'download', loaded, total, fromCache: false });
  if (loaded !== m.bytes) throw new Error(`Model download was incomplete (${loaded} of ${m.bytes} bytes).`);

  emit({ type: 'stage', stage: 'verifying' });
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  if (digest !== m.sha256) throw new Error('The downloaded model failed its integrity check and was discarded.');

  await cache
    ?.put(m.url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } }))
    .catch(() => undefined); // storage full: still usable this session
  return { bytes, fromCache: false };
}

// ---------- inference ----------

async function createSession(bytes: Uint8Array, backend: Backend): Promise<ort.InferenceSession> {
  return ort.InferenceSession.create(bytes, {
    executionProviders: [backend],
    graphOptimizationLevel: 'all',
    freeDimensionOverrides: { batch_size: 1 },
  });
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
  const out = await session!.run({ [m.inputName]: tensor });
  tensor.dispose();
  const result = out[m.outputName];
  if (!result) throw new Error(`Model output "${m.outputName}" missing`);
  const data = (await result.getData()) as Float32Array;
  result.dispose();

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
  const ratio = eo / Math.max(ei, 1e-12);
  if (ratio > 100) return 'the model output was implausibly loud';
  return null;
}

async function tryBackend(bytes: Uint8Array, backend: Backend): Promise<number> {
  emit({ type: 'stage', stage: 'loading', backend });
  await session?.release().catch(() => undefined);
  session = await createSession(bytes, backend);
  emit({ type: 'stage', stage: 'testing', backend });
  const n = chunkSamples(model!);
  const [l, r] = testSignal(n, model!.sampleRate);
  let t0 = performance.now();
  let out = await runChunk(l, r);
  let ms = performance.now() - t0;
  const problem = checkOutput(out, [l, r]);
  if (problem) throw new Error(problem);
  if (backend === 'webgpu') {
    // The first GPU run includes shader compilation; time a second one.
    t0 = performance.now();
    out = await runChunk(l, r);
    ms = performance.now() - t0;
  }
  return ms;
}

async function prepare(m: SeparationModel, runtimeBase: string, preferGpu: boolean) {
  model = m;
  stft = new Stft(m.nFft, m.hop);
  // The engine's .wasm is bundled by Vite (same origin, hashed filename);
  // only override when a deployment explicitly provides another location.
  if (runtimeBase) ort.env.wasm.wasmPaths = runtimeBase;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  ort.env.logLevel = 'error';

  let bytes: Uint8Array;
  let fromCache = false;
  try {
    ({ bytes, fromCache } = await loadModelBytes(m));
  } catch (err) {
    emit({ type: 'error', stage: 'download', message: (err as Error).message || 'Model download failed.' });
    return;
  }

  let fallbackReason: string | null = null;
  const gpu = (navigator as Navigator & { gpu?: unknown }).gpu;
  if (preferGpu && gpu) {
    try {
      const chunkMs = await tryBackend(bytes, 'webgpu');
      emit({ type: 'ready', backend: 'webgpu', chunkMs, fallbackReason: null, fromCache });
      return;
    } catch (err) {
      fallbackReason = `GPU test failed: ${(err as Error).message}`;
    }
  } else if (preferGpu) {
    fallbackReason = 'WebGPU is not available in this browser.';
  }

  try {
    const chunkMs = await tryBackend(bytes, 'wasm');
    emit({ type: 'ready', backend: 'wasm', chunkMs, fallbackReason, fromCache });
  } catch (err) {
    await session?.release().catch(() => undefined);
    session = null;
    const msg = (err as Error).message || String(err);
    emit({
      type: 'error',
      stage: /memory|alloc|OOM/i.test(msg) ? 'load' : 'test',
      message: /memory|alloc|OOM/i.test(msg) ? `Not enough memory to run the AI model (${msg}).` : `The AI test failed: ${msg}`,
    });
  }
}

async function separate(left: Float32Array, right: Float32Array, sampleRate: number, pauseMs = 0) {
  const m = model;
  if (!session || !m) {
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
    emit({ type: 'progress', done: 0, total: plan.starts.length });
    for (let i = 0; i < plan.starts.length; i += 1) {
      const out = await runChunk(readChunk(plan, left, i), readChunk(plan, right, i));
      asm.add(i, out);
      emit({ type: 'progress', done: i + 1, total: plan.starts.length });
      // On phones the graphics chip also draws the screen: give it a moment
      // between pieces so the phone stays usable.
      if (pauseMs > 0) await new Promise((r) => setTimeout(r, pauseMs));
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
