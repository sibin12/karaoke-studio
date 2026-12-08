import { initialEdit, type EditDecision } from '../lib/dsp/edit';
import type { PortionFix } from '../lib/dsp/fixes';
import type { FormatInfo } from '../lib/media/formats';
import type { Peaks } from '../lib/media/peaks';
import { clamp } from '../lib/media/time';

export type Screen = 'home' | 'karaoke' | 'prepare' | 'video' | 'export';

/** What the user said they want to do on the home screen. */
export type Intent = 'karaoke' | 'trim' | 'video';

export type TrackKey = 'original' | 'karaoke' | 'vocals';

export interface Stems {
  method: 'ai' | 'basic';
  instrumental: AudioBuffer;
  vocals: AudioBuffer;
  /** Human-readable description, e.g. "AI · GPU" or "Basic · strength 100%". */
  detail: string;
}

/** Competition preparation: a non-destructive edit with undo/redo. */
export interface Prep {
  track: TrackKey;
  edit: EditDecision;
  past: EditDecision[];
  future: EditDecision[];
  /** Merge key + time of the last edit, so a drag or slider move is one undo step. */
  lastKey: string | null;
  lastAt: number;
}

const COALESCE_MS = 1500;
const HISTORY_LIMIT = 100;

export interface Source {
  file: File;
  /** Object URL for previews. Revoked when the source is replaced. */
  url: string;
  format: FormatInfo;
  duration: number;
  width: number;
  height: number;
  /** False when the browser cannot play the file (preview unavailable). */
  playable: boolean;
}

export type AudioTrack =
  | { status: 'idle' }
  | { status: 'decoding'; message: string; progress: number | null }
  | { status: 'ready'; buffer: AudioBuffer; peaks: Peaks | null; via: 'browser' | 'ffmpeg' }
  | { status: 'no-audio' }
  | { status: 'error'; message: string };

export interface Range {
  start: number;
  end: number;
}

export interface ProjectState {
  screen: Screen;
  intent: Intent;
  /** The karaoke version in use (one of `results`). */
  stems: Stems | null;
  /** Every karaoke version made for this file, so trying one method never throws away the other. */
  results: { ai: Stems | null; basic: Stems | null };
  /**
   * Audio computed for "remove more voice" fixes (a second AI pass), keyed by
   * fix id and cut to the fix's range. Kept outside the undo history; an
   * undone fix simply stops using its entry.
   */
  fixAudio: Record<string, Float32Array[]>;
  prep: Prep;
  source: Source | null;
  audio: AudioTrack;
  /** The kept part of the media (trim in/out). */
  clip: Range;
  /** A temporary range dragged on the timeline. */
  selection: Range | null;
  youtubeId: string | null;
}

export type Action =
  | { type: 'go'; screen: Screen }
  | { type: 'load-source'; source: Source }
  | { type: 'clear-source' }
  | { type: 'audio'; audio: AudioTrack }
  | { type: 'peaks'; peaks: Peaks }
  | { type: 'set-clip'; clip: Range }
  | { type: 'set-in'; time: number }
  | { type: 'set-out'; time: number }
  | { type: 'reset-clip' }
  | { type: 'select'; selection: Range | null }
  | { type: 'trim-to-selection' }
  | { type: 'youtube'; id: string | null }
  | { type: 'intent'; intent: Intent }
  /** `activate: false` stores a version without switching to it (default: switch). */
  | { type: 'stems'; stems: Stems | null; activate?: boolean }
  | { type: 'use-stems'; method: Stems['method'] }
  | { type: 'fix-audio'; id: string; channels: Float32Array[] }
  | { type: 'prep-track'; track: TrackKey }
  /** `coalesce`: consecutive edits with the same key (within 1.5 s) form one undo step. */
  | { type: 'prep-edit'; edit: EditDecision; coalesce?: string; at?: number }
  /** Append a fix to the edit as it is *now* (for fixes that finish later). */
  | { type: 'prep-add-fix'; fix: PortionFix }
  | { type: 'prep-undo' }
  | { type: 'prep-redo' }
  | { type: 'prep-reset' };

const emptyPrep = (duration: number, track: TrackKey = 'original'): Prep => ({
  track,
  edit: initialEdit(duration),
  past: [],
  future: [],
  lastKey: null,
  lastAt: 0,
});

export const initialState: ProjectState = {
  screen: 'home',
  intent: 'karaoke',
  stems: null,
  results: { ai: null, basic: null },
  fixAudio: {},
  prep: emptyPrep(0),
  source: null,
  audio: { status: 'idle' },
  clip: { start: 0, end: 0 },
  selection: null,
  youtubeId: null,
};

/** Shortest clip we allow, so exports never end up empty. */
export const MIN_CLIP = 0.05;

export function normaliseRange(range: Range, duration: number): Range {
  const a = clamp(Math.min(range.start, range.end), 0, duration);
  const b = clamp(Math.max(range.start, range.end), 0, duration);
  return { start: a, end: b };
}

export function reducer(state: ProjectState, action: Action): ProjectState {
  const duration = state.source?.duration ?? 0;
  switch (action.type) {
    case 'go':
      if (action.screen !== 'home' && !state.source) return state;
      if (action.screen === 'video' && state.source?.format.kind !== 'video') return state;
      return { ...state, screen: action.screen };
    case 'load-source': {
      const kind = action.source.format.kind;
      const screen: Screen =
        state.intent === 'trim' ? 'prepare' : state.intent === 'video' && kind === 'video' ? 'video' : 'karaoke';
      return {
        ...state,
        screen,
        stems: null,
        results: { ai: null, basic: null },
        fixAudio: {},
        prep: emptyPrep(action.source.duration),
        source: action.source,
        audio: { status: 'idle' },
        clip: { start: 0, end: action.source.duration },
        selection: null,
      };
    }
    case 'clear-source':
      return { ...initialState, youtubeId: state.youtubeId, intent: state.intent };
    case 'audio':
      return { ...state, audio: action.audio };
    case 'peaks':
      return state.audio.status === 'ready'
        ? { ...state, audio: { ...state.audio, peaks: action.peaks } }
        : state;
    case 'set-clip': {
      const clip = normaliseRange(action.clip, duration);
      return clip.end - clip.start < MIN_CLIP ? state : { ...state, clip };
    }
    case 'set-in': {
      const start = clamp(action.time, 0, state.clip.end - MIN_CLIP);
      return { ...state, clip: { ...state.clip, start } };
    }
    case 'set-out': {
      const end = clamp(action.time, state.clip.start + MIN_CLIP, duration);
      return { ...state, clip: { ...state.clip, end } };
    }
    case 'reset-clip':
      return { ...state, clip: { start: 0, end: duration }, selection: null };
    case 'select':
      return {
        ...state,
        selection: action.selection ? normaliseRange(action.selection, duration) : null,
      };
    case 'trim-to-selection': {
      const sel = state.selection;
      if (!sel || sel.end - sel.start < MIN_CLIP) return state;
      return { ...state, clip: sel, selection: null };
    }
    case 'youtube':
      return { ...state, youtubeId: action.id };
    case 'intent':
      return { ...state, intent: action.intent };
    case 'fix-audio':
      return { ...state, fixAudio: { ...state.fixAudio, [action.id]: action.channels } };
    case 'use-stems': {
      const chosen = state.results[action.method];
      return chosen ? { ...state, stems: chosen } : state;
    }
    case 'stems':
      if (action.stems && action.activate === false && state.stems) {
        return { ...state, results: { ...state.results, [action.stems.method]: action.stems } };
      }
      return {
        ...state,
        stems: action.stems,
        results: action.stems ? { ...state.results, [action.stems.method]: action.stems } : state.results,
        // New karaoke → prepare it by default; keep the user's edits (same timeline).
        prep: { ...state.prep, track: action.stems ? 'karaoke' : 'original' },
      };
    case 'prep-track':
      if (action.track !== 'original' && !state.stems) return state;
      return { ...state, prep: { ...state.prep, track: action.track } };
    case 'prep-edit': {
      const { prep } = state;
      if (action.edit === prep.edit) return state;
      const at = action.at ?? 0;
      const key = action.coalesce ?? null;
      const merge = key !== null && prep.lastKey === key && at - prep.lastAt < COALESCE_MS && prep.past.length > 0;
      return {
        ...state,
        prep: {
          ...prep,
          edit: action.edit,
          past: merge ? prep.past : [...prep.past, prep.edit].slice(-HISTORY_LIMIT),
          future: [],
          lastKey: key,
          lastAt: at,
        },
      };
    }
    case 'prep-add-fix': {
      const { prep } = state;
      const edit = { ...prep.edit, fixes: [...prep.edit.fixes, action.fix] };
      return { ...state, prep: { ...prep, edit, past: [...prep.past, prep.edit].slice(-HISTORY_LIMIT), future: [], lastKey: null } };
    }
    case 'prep-undo': {
      const { prep } = state;
      const prev = prep.past[prep.past.length - 1];
      if (!prev) return state;
      return { ...state, prep: { ...prep, edit: prev, past: prep.past.slice(0, -1), future: [prep.edit, ...prep.future], lastKey: null } };
    }
    case 'prep-redo': {
      const { prep } = state;
      const next = prep.future[0];
      if (!next) return state;
      return { ...state, prep: { ...prep, edit: next, past: [...prep.past, prep.edit], future: prep.future.slice(1), lastKey: null } };
    }
    case 'prep-reset': {
      const { prep } = state;
      const fresh = initialEdit(duration);
      return { ...state, prep: { ...prep, edit: fresh, past: [...prep.past, prep.edit].slice(-HISTORY_LIMIT), future: [], lastKey: null } };
    }
  }
}
