const RESERVED = /[<>:"/\\|?*]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;

/** Make a user-entered name safe for a download on Windows, macOS and Linux. */
export function sanitizeFilename(name: string, fallback = 'export'): string {
  const cleaned = name
    .replace(CONTROL, '')
    .replace(RESERVED, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '');
  const result = cleaned.slice(0, 120);
  return result || fallback;
}

/** Strip a known media extension the user may have typed, then add the right one. */
export function withExtension(name: string, extension: string): string {
  const safe = sanitizeFilename(name);
  const ext = extension.replace(/^\./, '').toLowerCase();
  const stripped = safe.replace(/\.(mp4|webm|mov|m4v|mp3|wav|m4a|aac|ogg|oga|opus)$/i, '');
  return `${stripped || 'export'}.${ext}`;
}

/** "My Song.final.mp4" → "My Song.final" */
export function baseName(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot > 0 ? filename.slice(0, dot) : filename;
}
