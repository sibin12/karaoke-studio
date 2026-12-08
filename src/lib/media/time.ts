export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** 83.456 → "01:23.456" (or "1:01:23.456" past an hour). */
export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const totalMs = Math.round(seconds * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  const mss = String(ms).padStart(3, '0');
  return h > 0 ? `${h}:${mm}:${ss}.${mss}` : `${mm}:${ss}.${mss}`;
}

/**
 * Parse "1:23.5", "01:02:03", "83.25" or "83" into seconds.
 * Returns null for anything that is not a valid non-negative time.
 */
export function parseTimecode(input: string): number | null {
  const text = input.trim();
  if (!text) return null;
  const parts = text.split(':');
  if (parts.length > 3) return null;
  let total = 0;
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i] ?? '';
    const isLast = i === parts.length - 1;
    const pattern = isLast ? /^\d+(\.\d+)?$/ : /^\d+$/;
    if (!pattern.test(part)) return null;
    const value = Number(part);
    if (!isLast && i > 0 && value >= 60) return null;
    total = total * 60 + value;
  }
  // Seconds field must be < 60 when minutes are given.
  if (parts.length > 1 && Number(parts[parts.length - 1]) >= 60) return null;
  return total;
}

/** FFmpeg-friendly seconds string with millisecond precision. */
export function toFfmpegTime(seconds: number): string {
  return Math.max(0, seconds).toFixed(3);
}

/** Parse the `time=00:01:02.34` field FFmpeg prints in its progress log. */
export function parseFfmpegLogTime(line: string): number | null {
  const match = /time=\s*(-?)(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(line);
  if (!match) return null;
  if (match[1] === '-') return 0;
  return Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4]);
}
