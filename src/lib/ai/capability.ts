/**
 * Quick, download-free checks of what this browser/device offers. These
 * never declare AI "ready" on their own — only a real test inference in the
 * worker does that (see separatorClient.runTest).
 */

export interface EnvironmentReport {
  webAssembly: boolean;
  simd: boolean;
  workers: boolean;
  cacheApi: boolean;
  webgpu: 'unavailable' | 'no-adapter' | 'available';
  gpuDescription: string | null;
  /** navigator.deviceMemory in GB (Chromium only; capped at 8). */
  deviceMemoryGb: number | null;
  cores: number;
  crossOriginIsolated: boolean;
  /** Free browser storage in bytes, if the browser reports it. */
  storageFree: number | null;
  /** Problems that make AI impossible here. */
  blockers: string[];
  /** Things that will make AI slow or risky. */
  warnings: string[];
}

// Minimal module using a v128 instruction (from wasm-feature-detect).
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

interface GpuLike {
  requestAdapter(): Promise<{ info?: { vendor?: string; architecture?: string; description?: string } } | null>;
}

export async function inspectEnvironment(modelBytes: number): Promise<EnvironmentReport> {
  const webAssembly = typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';
  let simd = false;
  try {
    simd = webAssembly && WebAssembly.validate(SIMD_PROBE);
  } catch {
    simd = false;
  }
  const workers = typeof Worker === 'function';
  const cacheApi = typeof caches === 'object';

  let webgpu: EnvironmentReport['webgpu'] = 'unavailable';
  let gpuDescription: string | null = null;
  const gpu = (navigator as Navigator & { gpu?: GpuLike }).gpu;
  if (gpu) {
    try {
      const adapter = await gpu.requestAdapter();
      webgpu = adapter ? 'available' : 'no-adapter';
      const info = adapter?.info;
      if (info) gpuDescription = [info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || null;
    } catch {
      webgpu = 'no-adapter';
    }
  }

  const deviceMemoryGb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null;
  const cores = navigator.hardwareConcurrency || 1;

  let storageFree: number | null = null;
  try {
    const est = await navigator.storage?.estimate?.();
    if (est?.quota !== undefined) storageFree = est.quota - (est.usage ?? 0);
  } catch {
    storageFree = null;
  }

  const blockers: string[] = [];
  const warnings: string[] = [];
  if (!webAssembly) blockers.push('This browser does not support WebAssembly.');
  else if (!simd) blockers.push('This browser lacks WebAssembly SIMD, which the AI engine needs. Update the browser.');
  if (!workers) blockers.push('This browser does not support Web Workers.');
  if (deviceMemoryGb !== null && deviceMemoryGb < 2) {
    blockers.push(`This device reports about ${deviceMemoryGb} GB of memory; the AI model needs roughly 1.5 GB free.`);
  } else if (deviceMemoryGb !== null && deviceMemoryGb < 4) {
    warnings.push(`This device reports ${deviceMemoryGb} GB of memory. AI processing may fail or slow the device down.`);
  }
  if (webgpu !== 'available') warnings.push('No GPU acceleration (WebGPU) — the AI will run on the processor, which is much slower.');
  if (!cacheApi) warnings.push('The model can’t be saved between visits in this browser, so it will download each time.');
  if (storageFree !== null && storageFree < modelBytes * 1.5) {
    warnings.push('Browser storage is nearly full, so the model may not be saved for next time.');
  }

  return { webAssembly, simd, workers, cacheApi, webgpu, gpuDescription, deviceMemoryGb, cores, crossOriginIsolated: self.crossOriginIsolated === true, storageFree, blockers, warnings };
}
