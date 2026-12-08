export type MediaKind = 'video' | 'audio';

export interface FormatInfo {
  kind: MediaKind;
  /** Lower-case extension without the dot. */
  extension: string;
  label: string;
}

const VIDEO_EXTENSIONS: Record<string, string> = {
  mp4: 'MP4',
  m4v: 'MP4',
  webm: 'WebM',
  mov: 'QuickTime MOV',
};

const AUDIO_EXTENSIONS: Record<string, string> = {
  mp3: 'MP3',
  wav: 'WAV',
  m4a: 'M4A',
  aac: 'AAC',
  ogg: 'Ogg',
  oga: 'Ogg',
  opus: 'Opus',
};

export const ACCEPT_ATTRIBUTE = [
  ...Object.keys(VIDEO_EXTENSIONS),
  ...Object.keys(AUDIO_EXTENSIONS),
]
  .map((ext) => `.${ext}`)
  .join(',');

export const SUPPORTED_LABEL = 'MP4, WebM, MOV video · MP3, WAV, M4A, AAC, OGG audio';

export function getExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0 || dot === filename.length - 1) return '';
  return filename.slice(dot + 1).toLowerCase();
}

export class UnsupportedFormatError extends Error {
  constructor(filename: string, mime: string) {
    super(
      `"${filename}"${mime ? ` (${mime})` : ''} is not a supported format. Supported: ${SUPPORTED_LABEL}.`,
    );
    this.name = 'UnsupportedFormatError';
  }
}

/**
 * Work out what kind of media a file is. The extension wins over the MIME
 * type, because browsers report MOV/M4A/OGG inconsistently (or not at all).
 */
export function detectFormat(filename: string, mime = ''): FormatInfo {
  const extension = getExtension(filename);
  const video = VIDEO_EXTENSIONS[extension];
  if (video) return { kind: 'video', extension, label: video };
  const audio = AUDIO_EXTENSIONS[extension];
  if (audio) return { kind: 'audio', extension, label: audio };

  // No usable extension: fall back on a MIME type we know how to handle.
  const lowerMime = mime.toLowerCase();
  if (lowerMime === 'video/mp4' || lowerMime === 'video/webm' || lowerMime === 'video/quicktime') {
    const ext = lowerMime === 'video/quicktime' ? 'mov' : lowerMime.split('/')[1] ?? '';
    return { kind: 'video', extension: ext, label: VIDEO_EXTENSIONS[ext] ?? ext.toUpperCase() };
  }
  const mimeAudio: Record<string, string> = {
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/wave': 'wav',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/aac': 'aac',
    'audio/ogg': 'ogg',
  };
  const ext = mimeAudio[lowerMime];
  if (ext) return { kind: 'audio', extension: ext, label: AUDIO_EXTENSIONS[ext] ?? ext };

  throw new UnsupportedFormatError(filename, mime);
}

/** Soft limit above which we warn: decoding needs several times the file size in RAM. */
export const LARGE_FILE_BYTES = 500 * 1024 * 1024;
/** Hard limit: FFmpeg.wasm's 32-bit heap cannot hold more than ~2 GB. */
export const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}
