import { useCallback, useEffect, useReducer, useRef } from 'react';
import { decodeMediaAudio } from '../lib/media/decode';
import { detectFormat, MAX_FILE_BYTES, formatBytes } from '../lib/media/formats';
import { probeMedia } from '../lib/media/probe';
import { peaksInWorker } from '../lib/workers/dspClient';
import { initialState, reducer, type Source } from './project';

/** Waveform resolution: enough for a 4K-wide timeline without re-computing. */
const PEAK_BUCKETS = 4000;

export interface ImportResult {
  ok: boolean;
  error?: string;
  warning?: string;
}

export function useProject() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const urlRef = useRef<string | null>(null);
  /** Increments per import so a slow decode can't overwrite a newer file. */
  const generation = useRef(0);

  const releaseUrl = useCallback(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  }, []);

  useEffect(() => releaseUrl, [releaseUrl]);

  const importFile = useCallback(
    async (file: File): Promise<ImportResult> => {
      let format;
      try {
        format = detectFormat(file.name, file.type);
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
      if (file.size === 0) return { ok: false, error: `"${file.name}" is empty.` };
      if (file.size > MAX_FILE_BYTES) {
        return {
          ok: false,
          error: `"${file.name}" is ${formatBytes(file.size)}. Browser processing is limited to ${formatBytes(MAX_FILE_BYTES)}; trim or compress it first.`,
        };
      }

      const gen = (generation.current += 1);
      releaseUrl();
      const url = URL.createObjectURL(file);
      urlRef.current = url;

      const probe = await probeMedia(url, format.kind);
      if (gen !== generation.current) return { ok: false };

      const source: Source = {
        file,
        url,
        format,
        duration: probe.duration,
        width: probe.width,
        height: probe.height,
        playable: probe.playable,
      };
      dispatch({ type: 'load-source', source });
      dispatch({ type: 'audio', audio: { status: 'decoding', message: 'Reading audio…', progress: null } });

      const result = await decodeMediaAudio(file, format.kind, probe.duration, (message, progress) => {
        if (gen === generation.current) {
          dispatch({ type: 'audio', audio: { status: 'decoding', message, progress: progress ?? null } });
        }
      });
      if (gen !== generation.current) return { ok: false };

      if (!result.ok) {
        dispatch({
          type: 'audio',
          audio: result.reason === 'no-audio' ? { status: 'no-audio' } : { status: 'error', message: result.message },
        });
        if (!probe.playable) {
          return {
            ok: false,
            error: `Your browser can't play "${file.name}" and FFmpeg couldn't read it either: ${result.message}`,
          };
        }
        return { ok: true };
      }

      // Unplayable audio files still get a duration from the decoded buffer.
      if (source.duration <= 0) {
        dispatch({ type: 'load-source', source: { ...source, duration: result.buffer.duration } });
      }
      dispatch({ type: 'audio', audio: { status: 'ready', buffer: result.buffer, peaks: null, via: result.via } });

      try {
        const peaks = await peaksInWorker(result.buffer, PEAK_BUCKETS);
        if (gen === generation.current) dispatch({ type: 'peaks', peaks });
      } catch (err) {
        if (gen === generation.current) {
          dispatch({ type: 'audio', audio: { status: 'error', message: `Waveform failed: ${(err as Error).message}` } });
        }
      }
      return { ok: true };
    },
    [releaseUrl],
  );

  const closeSource = useCallback(() => {
    generation.current += 1;
    releaseUrl();
    dispatch({ type: 'clear-source' });
  }, [releaseUrl]);

  return { state, dispatch, importFile, closeSource };
}
