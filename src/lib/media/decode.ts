import { decodeToWavArgs } from '../ffmpeg/commands';
import { FfmpegError, runFfmpeg } from '../ffmpeg/ffmpegClient';
import { LARGE_FILE_BYTES, type MediaKind } from './formats';

export const DECODE_SAMPLE_RATE = 44100;

export type DecodeResult =
  | { ok: true; buffer: AudioBuffer; via: 'browser' | 'ffmpeg' }
  | { ok: false; reason: 'no-audio' | 'failed'; message: string };

async function decodeBytes(bytes: ArrayBuffer): Promise<AudioBuffer> {
  // An OfflineAudioContext decodes without needing a user gesture, and
  // resamples everything to one rate so later mixing stays simple.
  const ctx = new OfflineAudioContext(2, 1, DECODE_SAMPLE_RATE);
  return ctx.decodeAudioData(bytes);
}

/**
 * Decode a file's audio track into PCM.
 * 1. Try the browser's native decoder (fast; handles most MP3/WAV/M4A/MP4/WebM).
 * 2. Fall back to FFmpeg.wasm → WAV for anything the browser refuses (often
 *    MOV or unusual codecs), and for very large videos so the whole file is
 *    never read into JS memory.
 */
export async function decodeMediaAudio(
  file: File,
  kind: MediaKind,
  duration: number,
  onStatus?: (text: string, progress?: number) => void,
): Promise<DecodeResult> {
  const skipBrowser = kind === 'video' && file.size > LARGE_FILE_BYTES;

  if (!skipBrowser) {
    try {
      onStatus?.('Decoding audio…');
      const buffer = await decodeBytes(await file.arrayBuffer());
      return { ok: true, buffer, via: 'browser' };
    } catch {
      // Fall through to FFmpeg.
    }
  }

  try {
    onStatus?.('Extracting audio with FFmpeg…', 0);
    const output = 'decoded.wav';
    const wav = await runFfmpeg({
      files: [file],
      args: ([input]) => decodeToWavArgs(input!, output, DECODE_SAMPLE_RATE),
      output,
      duration,
      onProgress: (p) => onStatus?.('Extracting audio with FFmpeg…', p),
    });
    const buffer = await decodeBytes(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer);
    return { ok: true, buffer, via: 'ffmpeg' };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof FfmpegError && /no audio track/i.test(message)) {
      return { ok: false, reason: 'no-audio', message };
    }
    return { ok: false, reason: 'failed', message };
  }
}
