import type { BasicKaraokeOptions } from '../dsp/basicKaraoke';
import type { EditDecision } from '../dsp/edit';
import type { Peaks } from '../media/peaks';
import type { DspRequest, DspResponse, TrackReport } from './dspProtocol';

type Pending = { resolve: (r: DspResponse) => void; reject: (e: Error) => void };
type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;
type Of<K extends DspResponse['type']> = Extract<DspResponse, { type: K }>;

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./dsp.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<DspResponse>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.type === 'error') p.reject(new Error(e.data.message));
    else p.resolve(e.data);
  };
  worker.onerror = (e) => {
    const err = new Error(`Audio worker crashed: ${e.message || 'out of memory or unknown error'}`);
    pending.forEach((p) => p.reject(err));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

async function send<K extends DspResponse['type']>(type: K, req: WithoutId<DspRequest>): Promise<Of<K>> {
  const id = nextId++;
  const transfer = req.channels.map((c) => c.buffer as ArrayBuffer);
  if (req.type === 'render-edit') {
    for (const chs of Object.values(req.fixInputs)) for (const c of chs) transfer.push(c.buffer as ArrayBuffer);
  }
  const res = await new Promise<DspResponse>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ ...req, id }, transfer);
  });
  if (res.type !== type) throw new Error('Unexpected worker response');
  return res as Of<K>;
}

/** Copies (getChannelData views can't be transferred without detaching the AudioBuffer). */
export function copyChannels(buffer: AudioBuffer, startFrame = 0, endFrame = buffer.length): Float32Array[] {
  const out: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c += 1) out.push(buffer.getChannelData(c).slice(startFrame, endFrame));
  return out;
}

export function toAudioBuffer(channels: Float32Array[], sampleRate: number): AudioBuffer {
  const length = Math.max(1, channels[0]?.length ?? 0);
  const buf = new AudioBuffer({ length, numberOfChannels: Math.max(1, channels.length), sampleRate });
  channels.forEach((ch, i) => buf.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
  return buf;
}

export async function peaksInWorker(buffer: AudioBuffer, buckets: number): Promise<Peaks> {
  return (await send('peaks', { type: 'peaks', channels: copyChannels(buffer), sampleRate: buffer.sampleRate, buckets })).peaks;
}

/** Encode `[start, end)` seconds of a buffer to WAV off the main thread. */
export async function wavInWorker(buffer: AudioBuffer, start = 0, end = buffer.duration, bitDepth: 16 | 24 = 16): Promise<ArrayBuffer> {
  const s = Math.max(0, Math.floor(start * buffer.sampleRate));
  const e = Math.min(buffer.length, Math.ceil(end * buffer.sampleRate));
  if (e <= s) throw new Error('The selection is empty');
  const res = await send('wav', { type: 'wav', channels: copyChannels(buffer, s, e), sampleRate: buffer.sampleRate, bitDepth });
  return res.wav;
}

export async function basicKaraokeInWorker(buffer: AudioBuffer, options: BasicKaraokeOptions) {
  const res = await send('basic-karaoke', { type: 'basic-karaoke', channels: copyChannels(buffer), sampleRate: buffer.sampleRate, options });
  return {
    instrumental: toAudioBuffer(res.instrumental, buffer.sampleRate),
    vocals: toAudioBuffer(res.vocals, buffer.sampleRate),
  };
}

/** `fixInputs` arrays are transferred (handed over), so pass copies. */
export async function renderEditInWorker(
  buffer: AudioBuffer,
  edit: EditDecision,
  fixInputs: Record<string, Float32Array[]> = {},
): Promise<{ buffer: AudioBuffer; limited: boolean; peakBeforeLimit: number }> {
  const res = await send('render-edit', { type: 'render-edit', channels: copyChannels(buffer), sampleRate: buffer.sampleRate, edit, fixInputs });
  return { buffer: toAudioBuffer(res.channels, buffer.sampleRate), limited: res.limited, peakBeforeLimit: res.peakBeforeLimit };
}

export async function analyseInWorker(buffer: AudioBuffer): Promise<TrackReport> {
  return (await send('analyse', { type: 'analyse', channels: copyChannels(buffer), sampleRate: buffer.sampleRate })).report;
}
