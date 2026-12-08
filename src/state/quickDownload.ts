import { isUnchanged } from '../lib/dsp/edit';
import { downloadBlob } from '../lib/download';
import { baseName, withExtension } from '../lib/media/filename';
import { wavInWorker } from '../lib/workers/dspClient';
import type { ProjectState } from './project';
import { renderPrepared, trackBuffer } from './renderPrepared';

/**
 * The one-click "Download my karaoke": a 16-bit WAV (the safest format for
 * competitions) of the karaoke in use — with the user's competition edits if
 * they made any on the karaoke track.
 */
export async function downloadKaraokeWav(state: ProjectState): Promise<string> {
  const { stems, prep, source } = state;
  if (!stems || !source) throw new Error('Make the karaoke first.');
  const edited = prep.track === 'karaoke' && !isUnchanged(prep.edit, stems.instrumental.duration);
  const buffer = edited ? (await renderPrepared(state))?.buffer ?? null : trackBuffer(state, 'karaoke');
  if (!buffer) throw new Error('The karaoke isn’t ready yet.');
  const wav = await wavInWorker(buffer, 0, buffer.duration, 16);
  const suffix = stems.method === 'basic' ? 'karaoke, basic' : 'karaoke';
  const filename = withExtension(`${baseName(source.file.name)} (${suffix}${edited ? ', edited' : ''})`, 'wav');
  downloadBlob(new Blob([wav], { type: 'audio/wav' }), filename);
  return filename;
}
