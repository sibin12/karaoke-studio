import { FFmpeg, FFFSType } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';
import { parseFfmpegLogTime } from '../media/time';

/**
 * A thin, serialised wrapper around FFmpeg.wasm. FFmpeg itself runs in the
 * library's own Web Worker, so the UI thread stays responsive. Only one job
 * runs at a time because the wasm instance has a single virtual filesystem.
 *
 * The single-threaded core is served from /ffmpeg on our own origin, which
 * means no CDN request and no cross-origin-isolation headers on the host.
 */

export class FfmpegError extends Error {
  readonly log: string;
  constructor(message: string, log: string) {
    super(message);
    this.name = 'FfmpegError';
    this.log = log;
  }
}

export class FfmpegCancelledError extends Error {
  constructor() {
    super('Processing was cancelled');
    this.name = 'FfmpegCancelledError';
  }
}

export interface RunOptions {
  /** Input files. They are mounted read-only (WORKERFS), not copied into memory. Names must be unique. */
  files: File[];
  /** Build the argument list from the mounted input paths (same order as `files`). */
  args: (inputPaths: string[]) => string[];
  /** Output filename inside the virtual FS (must match the one in args). */
  output: string;
  /** Expected output duration, for progress. */
  duration: number;
  onProgress?: (fraction: number) => void;
}

type LoadState = 'idle' | 'loading' | 'ready';

let instance: FFmpeg | null = null;
let loadPromise: Promise<FFmpeg> | null = null;
let state: LoadState = 'idle';
let queue: Promise<unknown> = Promise.resolve();
let cancelled = false;
const loadListeners = new Set<(s: LoadState) => void>();

function setState(next: LoadState) {
  state = next;
  loadListeners.forEach((fn) => fn(next));
}

export function getFfmpegState(): LoadState {
  return state;
}

export function onFfmpegState(fn: (s: LoadState) => void): () => void {
  loadListeners.add(fn);
  return () => loadListeners.delete(fn);
}

function coreBase(): string {
  return new URL(`${import.meta.env.BASE_URL}ffmpeg/`, window.location.href).href;
}

/** Load (once) the ~32 MB FFmpeg core. Safe to call repeatedly. */
export function loadFfmpeg(): Promise<FFmpeg> {
  if (loadPromise) return loadPromise;
  setState('loading');
  loadPromise = (async () => {
    const ff = new FFmpeg();
    const base = coreBase();
    try {
      // Blob URLs sidestep dev-server module rewriting of the core script.
      await ff.load({
        coreURL: await toBlobURL(`${base}ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${base}ffmpeg-core.wasm`, 'application/wasm'),
      });
    } catch (err) {
      loadPromise = null;
      setState('idle');
      throw new Error(
        `Could not load the FFmpeg media engine (${err instanceof Error ? err.message : String(err)}). ` +
          'Check that public/ffmpeg was deployed with the site.',
      );
    }
    instance = ff;
    setState('ready');
    return ff;
  })();
  return loadPromise;
}

/** Abort the running job. The worker is killed and reloaded on next use. */
export function cancelFfmpeg(): void {
  if (!instance) return;
  cancelled = true;
  instance.terminate();
  instance = null;
  loadPromise = null;
  setState('idle');
}

let jobCounter = 0;

/** Run one FFmpeg job and return the output bytes. */
export function runFfmpeg(opts: RunOptions): Promise<Uint8Array> {
  const job = queue.then(() => runNow(opts));
  // Keep the queue alive even when a job fails.
  queue = job.catch(() => undefined);
  return job;
}

async function runNow({ files, args, output, duration, onProgress }: RunOptions): Promise<Uint8Array> {
  cancelled = false;
  const ff = await loadFfmpeg();
  const dir = `/job${(jobCounter += 1)}`;
  const tail: string[] = [];

  const onLog = ({ message }: { message: string }) => {
    tail.push(message);
    if (tail.length > 40) tail.shift();
    const t = parseFfmpegLogTime(message);
    if (t !== null && duration > 0) onProgress?.(Math.min(0.99, t / duration));
  };
  ff.on('log', onLog);

  let mounted = false;
  const copied: string[] = [];
  try {
    await ff.createDir(dir);
    let inputPaths: string[];
    try {
      await ff.mount(FFFSType.WORKERFS, { files }, dir);
      mounted = true;
      inputPaths = files.map((f) => `${dir}/${f.name}`);
    } catch {
      // Fallback: copy into the wasm heap (uses more memory).
      inputPaths = [];
      for (const [i, f] of files.entries()) {
        const path = `${dir}/input${i}.${f.name.split('.').pop() ?? 'bin'}`;
        await ff.writeFile(path, new Uint8Array(await f.arrayBuffer()));
        copied.push(path);
        inputPaths.push(path);
      }
    }

    onProgress?.(0);
    const code = await ff.exec(args(inputPaths));
    if (cancelled) throw new FfmpegCancelledError();
    if (code !== 0) throw new FfmpegError(explain(tail), tail.join('\n'));

    const data = await ff.readFile(output);
    if (typeof data === 'string') throw new FfmpegError('Unexpected text output from FFmpeg', tail.join('\n'));
    if (data.byteLength === 0) throw new FfmpegError('FFmpeg produced an empty file', tail.join('\n'));
    onProgress?.(1);
    return data;
  } catch (err) {
    if (cancelled) throw new FfmpegCancelledError();
    if (err instanceof FfmpegError) throw err;
    throw new FfmpegError(
      `Media processing failed: ${err instanceof Error ? err.message : String(err)}`,
      tail.join('\n'),
    );
  } finally {
    // After cancel the instance is gone; nothing to clean.
    if (!cancelled && instance === ff) {
      ff.off('log', onLog);
      await ff.deleteFile(output).catch(() => undefined);
      if (mounted) await ff.unmount(dir).catch(() => undefined);
      for (const p of copied) await ff.deleteFile(p).catch(() => undefined);
      await ff.deleteDir(dir).catch(() => undefined);
    }
  }
}

/** Turn FFmpeg's log tail into a sentence a user can act on. */
export function explain(tail: readonly string[]): string {
  const log = tail.join('\n');
  if (/matches no streams|does not contain any stream|Stream map '0:a:0'/i.test(log)) {
    return 'This file has no audio track.';
  }
  if (/Unknown encoder|Encoder not found/i.test(log)) {
    return 'This FFmpeg build cannot encode the chosen format. Try another output format.';
  }
  if (/Invalid data found when processing input|moov atom not found/i.test(log)) {
    return 'The file looks damaged or uses a codec FFmpeg.wasm cannot read.';
  }
  if (/Cannot allocate memory|out of memory|OOM/i.test(log)) {
    return 'The browser ran out of memory. Try a shorter selection, a lower resolution, or a smaller file.';
  }
  const last = [...tail].reverse().find((l) => /error|invalid|failed/i.test(l));
  return last ? `FFmpeg error: ${last.trim()}` : 'FFmpeg could not process this file.';
}
