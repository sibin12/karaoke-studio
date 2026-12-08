import type { EditDecision } from '../lib/dsp/edit';
import { fixSamples, type PortionFix } from '../lib/dsp/fixes';
import { renderEditInWorker } from '../lib/workers/dspClient';
import type { ProjectState, TrackKey } from './project';

export function trackBuffer(state: ProjectState, key: TrackKey): AudioBuffer | null {
  if (key === 'original') return state.audio.status === 'ready' ? state.audio.buffer : null;
  if (!state.stems) return null;
  return key === 'karaoke' ? state.stems.instrumental : state.stems.vocals;
}

/** Identifies the audio a "clean" fix was computed from, e.g. "karaoke:ai". */
export function trackBasis(state: ProjectState): string {
  const t = state.prep.track;
  return t === 'original' ? 'original' : `${t}:${state.stems?.method ?? 'none'}`;
}

function slice(buffer: AudioBuffer, fix: PortionFix): Float32Array[] {
  const [a, b] = fixSamples(fix, buffer.sampleRate, buffer.length);
  const out: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c += 1) out.push(buffer.getChannelData(c).slice(a, b));
  return out;
}

/** Why a fix can't be applied to the current track (or null if it can). */
export function fixProblem(state: ProjectState, fix: PortionFix): string | null {
  switch (fix.kind) {
    case 'version':
      if (fix.version === 'original') return state.audio.status === 'ready' ? null : 'Original not loaded';
      return state.results[fix.version!] ? null : `No ${fix.version === 'ai' ? 'AI' : 'Basic'} version yet`;
    case 'guide':
      return state.stems ? null : 'Make karaoke first';
    case 'clean':
      if (fix.basis !== trackBasis(state)) return 'Made for a different track — not applied here';
      return state.fixAudio[fix.id] ? null : 'Still processing';
    default:
      return null;
  }
}

/** Copies of the audio each applicable fix needs. */
export function fixInputsFor(state: ProjectState, edit: EditDecision): Record<string, Float32Array[]> {
  const inputs: Record<string, Float32Array[]> = {};
  for (const fix of edit.fixes) {
    if (fixProblem(state, fix)) continue;
    if (fix.kind === 'version') {
      const buf = fix.version === 'original' ? trackBuffer(state, 'original') : state.results[fix.version!]!.instrumental;
      if (buf) inputs[fix.id] = slice(buf, fix);
    } else if (fix.kind === 'guide') {
      inputs[fix.id] = slice(state.stems!.vocals, fix);
    } else if (fix.kind === 'clean') {
      inputs[fix.id] = state.fixAudio[fix.id]!.map((c) => c.slice());
    }
  }
  return inputs;
}

/** Render the prepared track exactly as Prepare plays it and Download saves it. */
export async function renderPrepared(state: ProjectState, edit: EditDecision = state.prep.edit) {
  const buffer = trackBuffer(state, state.prep.track);
  if (!buffer) return null;
  return renderEditInWorker(buffer, edit, fixInputsFor(state, edit));
}
