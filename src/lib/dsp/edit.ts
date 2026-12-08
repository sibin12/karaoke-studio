import { dbToGain, peak } from './analysis';
import { applyFixes, type PortionFix } from './fixes';

/**
 * Non-destructive edit of one audio track. The source PCM is never changed;
 * `renderEdit` produces the result on demand, so the original is always
 * preserved and every change can be previewed, undone or reverted.
 *
 * All times in `segments` are in SOURCE seconds.
 */
export interface EditDecision {
  /** Kept parts of the source, sorted and non-overlapping, played back to back. */
  segments: Segment[];
  /** Volume change in dB (applied after normalising). */
  gainDb: number;
  fadeIn: number;
  fadeOut: number;
  /** Silence added before the first sound, in seconds. */
  introSilence: number;
  /** Peak-normalise to NORMALIZE_TARGET_DB before applying gain. */
  normalize: boolean;
  /** Fixes for individual parts of the song, applied in order before cutting. */
  fixes: PortionFix[];
}

export interface Segment {
  start: number;
  end: number;
}

export const NORMALIZE_TARGET_DB = -1;
/** Crossfade length used where two segments are joined (prevents clicks). */
export const JOIN_FADE = 0.012;
export const MIN_SEGMENT = 0.05;

export function initialEdit(duration: number): EditDecision {
  return { segments: [{ start: 0, end: duration }], gainDb: 0, fadeIn: 0, fadeOut: 0, introSilence: 0, normalize: false, fixes: [] };
}

export function editedDuration(edit: EditDecision): number {
  return edit.introSilence + edit.segments.reduce((sum, s) => sum + (s.end - s.start), 0);
}

export function isUnchanged(edit: EditDecision, duration: number): boolean {
  const s = edit.segments;
  return (
    s.length === 1 && s[0]!.start <= 1e-6 && s[0]!.end >= duration - 1e-6 &&
    edit.gainDb === 0 && edit.fadeIn === 0 && edit.fadeOut === 0 && edit.introSilence === 0 && !edit.normalize &&
    edit.fixes.length === 0
  );
}

function tidy(segments: Segment[]): Segment[] {
  return segments
    .filter((s) => s.end - s.start >= MIN_SEGMENT)
    .sort((a, b) => a.start - b.start);
}

/** Remove [start, end) of the source from the kept segments. */
export function deleteRange(edit: EditDecision, start: number, end: number): EditDecision {
  const a = Math.min(start, end);
  const b = Math.max(start, end);
  const next: Segment[] = [];
  for (const s of edit.segments) {
    if (s.end <= a || s.start >= b) next.push(s);
    else {
      if (s.start < a) next.push({ start: s.start, end: a });
      if (s.end > b) next.push({ start: b, end: s.end });
    }
  }
  const segments = tidy(next);
  return segments.length === 0 ? edit : { ...edit, segments };
}

/** Keep only [start, end): everything else is removed. */
export function keepOnly(edit: EditDecision, start: number, end: number): EditDecision {
  const a = Math.min(start, end);
  const b = Math.max(start, end);
  const segments = tidy(
    edit.segments.map((s) => ({ start: Math.max(s.start, a), end: Math.min(s.end, b) })).filter((s) => s.end > s.start),
  );
  return segments.length === 0 ? edit : { ...edit, segments };
}

/** Split the segment containing `time` into two sections. */
export function splitAt(edit: EditDecision, time: number): EditDecision {
  const idx = edit.segments.findIndex((s) => time > s.start + MIN_SEGMENT && time < s.end - MIN_SEGMENT);
  if (idx < 0) return edit;
  const s = edit.segments[idx]!;
  const segments = [...edit.segments];
  segments.splice(idx, 1, { start: s.start, end: time }, { start: time, end: s.end });
  return { ...edit, segments };
}

export function deleteSegment(edit: EditDecision, index: number): EditDecision {
  if (edit.segments.length <= 1 || !edit.segments[index]) return edit;
  return { ...edit, segments: edit.segments.filter((_, i) => i !== index) };
}

/** Move the overall start marker: drop everything before `time`. */
export function setStart(edit: EditDecision, time: number): EditDecision {
  const end = edit.segments[edit.segments.length - 1]!.end;
  return keepOnly(edit, Math.min(time, end - MIN_SEGMENT), Infinity);
}

/** Move the overall end marker: drop everything after `time`. */
export function setEnd(edit: EditDecision, time: number): EditDecision {
  const start = edit.segments[0]!.start;
  return keepOnly(edit, -Infinity, Math.max(time, start + MIN_SEGMENT));
}

/**
 * Re-open the start/end so markers can be dragged outwards again: the first
 * kept segment is extended back to `time` (and likewise for the end).
 */
export function extendStart(edit: EditDecision, time: number): EditDecision {
  const [first, ...rest] = edit.segments;
  if (!first) return edit;
  if (time >= first.start) return setStart(edit, time);
  return { ...edit, segments: [{ start: Math.max(0, time), end: first.end }, ...rest] };
}

export function extendEnd(edit: EditDecision, time: number, duration: number): EditDecision {
  const segs = edit.segments;
  const last = segs[segs.length - 1];
  if (!last) return edit;
  if (time <= last.end) return setEnd(edit, time);
  return { ...edit, segments: [...segs.slice(0, -1), { start: last.start, end: Math.min(duration, time) }] };
}

/** Map a time in the edited output to the matching source time (for the playhead). */
export function outputToSource(edit: EditDecision, t: number): number {
  let remaining = t - edit.introSilence;
  const first = edit.segments[0];
  if (!first) return 0;
  if (remaining <= 0) return first.start;
  for (const s of edit.segments) {
    const len = s.end - s.start;
    if (remaining <= len) return s.start + remaining;
    remaining -= len;
  }
  return edit.segments[edit.segments.length - 1]!.end;
}

/** Map a source time to the edited output, or null if that moment was removed. */
export function sourceToOutput(edit: EditDecision, t: number): number | null {
  let acc = edit.introSilence;
  for (const s of edit.segments) {
    if (t >= s.start && t <= s.end) return acc + (t - s.start);
    acc += s.end - s.start;
  }
  return null;
}

export interface RenderResult {
  channels: Float32Array[];
  /** Peak level of the result before the safety limiter, in linear gain. */
  peakBeforeLimit: number;
  /** True if the result had to be limited to avoid clipping. */
  limited: boolean;
}

/**
 * Apply an EditDecision to source PCM. `fixInputs` holds the audio each
 * portion fix needs (keyed by fix id, cut to exactly that fix's range).
 */
export function renderEdit(
  original: readonly Float32Array[],
  sampleRate: number,
  edit: EditDecision,
  fixInputs: Record<string, Float32Array[]> = {},
): RenderResult {
  const sr = sampleRate;
  // Portion fixes change sample values only (never timing), so they are
  // applied to a copy of the source before any cutting.
  const source = edit.fixes.length ? applyFixes(original.map((c) => c.slice()), sr, edit.fixes, fixInputs) : original;
  const srcLen = source[0]?.length ?? 0;
  const segs = edit.segments
    .map((s) => ({ a: Math.max(0, Math.round(s.start * sr)), b: Math.min(srcLen, Math.round(s.end * sr)) }))
    .filter((s) => s.b > s.a);
  const xfade = Math.round(JOIN_FADE * sr);
  const intro = Math.round(Math.max(0, edit.introSilence) * sr);
  const bodyLen = segs.reduce((sum, s) => sum + (s.b - s.a), 0);
  const total = intro + bodyLen;

  const out = source.map(() => new Float32Array(total));
  // 1. Concatenate segments, with short fades at every internal join.
  source.forEach((ch, c) => {
    const dst = out[c]!;
    let pos = intro;
    segs.forEach((s, i) => {
      const len = s.b - s.a;
      dst.set(ch.subarray(s.a, s.b), pos);
      const f = Math.min(xfade, Math.floor(len / 2));
      if (i > 0) for (let k = 0; k < f; k += 1) dst[pos + k]! *= k / f;
      if (i < segs.length - 1) for (let k = 0; k < f; k += 1) dst[pos + len - 1 - k]! *= k / f;
      pos += len;
    });
  });

  // 2. Fade in / out over the musical body (not the intro silence).
  const fi = Math.min(bodyLen, Math.round(Math.max(0, edit.fadeIn) * sr));
  const fo = Math.min(bodyLen, Math.round(Math.max(0, edit.fadeOut) * sr));
  for (const dst of out) {
    for (let k = 0; k < fi; k += 1) dst[intro + k]! *= fadeCurve(k / fi);
    for (let k = 0; k < fo; k += 1) dst[total - 1 - k]! *= fadeCurve(k / fo);
  }

  // 3. Normalise, then gain.
  let gain = dbToGain(edit.gainDb);
  if (edit.normalize) {
    const p = peak(out);
    if (p > 0) gain *= dbToGain(NORMALIZE_TARGET_DB) / p;
  }
  let peakAfter = 0;
  for (const dst of out) {
    for (let i = 0; i < dst.length; i += 1) {
      const v = dst[i]! * gain;
      dst[i] = v;
      const a = Math.abs(v);
      if (a > peakAfter) peakAfter = a;
    }
  }

  // 4. Safety: never write samples past full scale.
  const limited = peakAfter > 1;
  if (limited) {
    const g = 0.999 / peakAfter;
    for (const dst of out) for (let i = 0; i < dst.length; i += 1) dst[i]! *= g;
  }
  return { channels: out, peakBeforeLimit: peakAfter, limited };
}

/** Equal-power-ish curve: smoother than linear for musical fades. */
function fadeCurve(x: number): number {
  return Math.sin((x * Math.PI) / 2) ** 2;
}
