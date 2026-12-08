import { toFfmpegTime } from '../media/time';

/**
 * Pure builders for FFmpeg argument lists. Keeping them free of I/O means
 * they are unit-tested and the UI never assembles command lines itself.
 */

export interface TimeRange {
  start: number;
  end: number;
}

export type AudioFormat = 'wav' | 'mp3' | 'flac' | 'm4a';
export type VideoContainer = 'mp4' | 'webm';
export type VideoMode = 'encode' | 'copy';

function rangeArgs(range: TimeRange | null): { pre: string[]; post: string[] } {
  if (!range) return { pre: [], post: [] };
  if (!(range.end > range.start)) throw new Error('Selection end must be after its start');
  // -ss before -i: fast input seek (frame-accurate when re-encoding).
  // -t after -i: output duration, which stays correct after the seek.
  return {
    pre: ['-ss', toFfmpegTime(range.start)],
    post: ['-t', toFfmpegTime(range.end - range.start)],
  };
}

/** Decode any input's first audio stream to 16-bit stereo WAV (used when the browser can't decode it). */
export function decodeToWavArgs(input: string, output: string, sampleRate = 44100): string[] {
  return ['-hide_banner', '-i', input, '-map', '0:a:0', '-vn', '-ac', '2', '-ar', String(sampleRate), '-c:a', 'pcm_s16le', '-y', output];
}

export interface AudioExportOptions {
  input: string;
  output: string;
  format: AudioFormat;
  range: TimeRange | null;
  /** MP3 bitrate in kbps; ignored for WAV. */
  bitrateKbps: number;
}

export function audioExportArgs(o: AudioExportOptions): string[] {
  const { pre, post } = rangeArgs(o.range);
  const codec = audioCodecArgs(o.format, o.bitrateKbps);
  return ['-hide_banner', ...pre, '-i', o.input, ...post, '-map', '0:a:0', '-vn', ...codec, '-y', o.output];
}

function audioCodecArgs(format: AudioFormat, kbps: number): string[] {
  switch (format) {
    case 'mp3':
      return ['-c:a', 'libmp3lame', '-b:a', `${clampBitrate(kbps)}k`];
    case 'm4a':
      return ['-c:a', 'aac', '-b:a', `${clampBitrate(kbps)}k`, '-movflags', '+faststart'];
    case 'flac':
      return ['-c:a', 'flac', '-compression_level', '5'];
    case 'wav':
      return ['-c:a', 'pcm_s16le'];
  }
}

/** Re-encode an already-rendered WAV to another audio format (no trimming). */
export function transcodeAudioArgs(input: string, output: string, format: AudioFormat, bitrateKbps: number): string[] {
  return ['-hide_banner', '-i', input, '-map', '0:a:0', '-vn', ...audioCodecArgs(format, bitrateKbps), '-y', output];
}

/** Where a video export's sound comes from. */
export type VideoAudioSource = 'original' | 'replacement' | 'none';

export interface VideoExportOptions {
  input: string;
  output: string;
  container: VideoContainer;
  mode: VideoMode;
  range: TimeRange | null;
  /** Target height in pixels, or null to keep the source size. Ignored in copy mode. */
  height: number | null;
  audioBitrateKbps: number;
  /** Whether the source has an audio stream at all. */
  hasAudio: boolean;
  /**
   * 'original' keeps the video's own sound, 'none' removes it, and
   * 'replacement' uses `replacementInput` (e.g. the karaoke track), which
   * must already be cut to the same range and start at 0.
   */
  audio: VideoAudioSource;
  replacementInput?: string;
}

export function videoExportArgs(o: VideoExportOptions): string[] {
  const { pre, post } = rangeArgs(o.range);
  const replace = o.audio === 'replacement';
  if (replace && !o.replacementInput) throw new Error('A replacement audio file is required');
  const keepAudio = replace || (o.hasAudio && o.audio === 'original');
  // Trailing '?' makes the audio map optional, so silent videos don't fail.
  const audioMap = replace ? ['-map', '1:a:0'] : keepAudio ? ['-map', '0:a:0?'] : [];
  const maps = ['-map', '0:v:0', ...audioMap];
  const audioOff = keepAudio ? [] : ['-an'];
  const inputs = ['-i', o.input, ...(replace ? ['-i', o.replacementInput!] : [])];
  // The replacement is already trimmed, so it only needs the output duration.
  const shortest = replace ? ['-shortest'] : [];

  if (o.mode === 'copy') {
    if (o.container !== 'mp4') throw new Error('Fast copy is only offered for MP4 output');
    // Seeking with -ss before the first -i only; the replacement starts at 0.
    const audioCodec = replace ? ['-c:a', 'aac', '-b:a', `${clampBitrate(o.audioBitrateKbps)}k`] : [];
    return [
      '-hide_banner', ...pre, ...inputs, ...post, ...maps,
      '-c:v', 'copy', ...(replace ? audioCodec : keepAudio ? ['-c:a', 'copy'] : []), ...audioOff, ...shortest,
      '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', '-y', o.output,
    ];
  }

  const scale = o.height ? ['-vf', `scale=-2:${evenHeight(o.height)}`] : [];
  const abr = `${clampBitrate(o.audioBitrateKbps)}k`;
  const codecs =
    o.container === 'mp4'
      ? [
          '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p',
          ...(keepAudio ? ['-c:a', 'aac', '-b:a', abr] : []),
          '-movflags', '+faststart',
        ]
      : [
          '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '2500k',
          ...(keepAudio ? ['-c:a', 'libvorbis', '-b:a', abr] : []),
        ];
  return ['-hide_banner', ...pre, ...inputs, ...post, ...maps, ...scale, ...codecs, ...audioOff, ...shortest, '-y', o.output];
}

export function clampBitrate(kbps: number): number {
  if (!Number.isFinite(kbps)) return 192;
  return Math.round(Math.min(320, Math.max(64, kbps)));
}

function evenHeight(h: number): number {
  const n = Math.max(2, Math.round(h));
  return n % 2 === 0 ? n : n - 1;
}
