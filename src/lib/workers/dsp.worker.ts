/// <reference lib="webworker" />
import { detectSilence, endsAbruptly, peak, stereoWidth } from '../dsp/analysis';
import { basicKaraoke } from '../dsp/basicKaraoke';
import { renderEdit } from '../dsp/edit';
import { computePeaks } from '../media/peaks';
import { encodeWav } from '../media/wav';
import type { DspRequest, DspResponse } from './dspProtocol';

/**
 * CPU-heavy, synchronous audio work runs here so long files never freeze
 * the editor: waveform peaks, WAV encoding, Basic Karaoke, edit rendering
 * and the competition checks.
 */
const ctx = self as unknown as DedicatedWorkerGlobalScope;
const buffers = (chs: Float32Array[]) => chs.map((c) => c.buffer as ArrayBuffer);

ctx.onmessage = (event: MessageEvent<DspRequest>) => {
  const req = event.data;
  try {
    switch (req.type) {
      case 'peaks': {
        const peaks = computePeaks(req.channels, req.sampleRate, req.buckets);
        post({ id: req.id, type: 'peaks', peaks }, [peaks.min.buffer, peaks.max.buffer]);
        break;
      }
      case 'wav': {
        const wav = encodeWav(req.channels, req.sampleRate, req.bitDepth);
        post({ id: req.id, type: 'wav', wav }, [wav]);
        break;
      }
      case 'basic-karaoke': {
        const { instrumental, vocals } = basicKaraoke(req.channels, req.sampleRate, req.options);
        post({ id: req.id, type: 'basic-karaoke', instrumental, vocals }, [...buffers(instrumental), ...buffers(vocals)]);
        break;
      }
      case 'render-edit': {
        const { channels, limited, peakBeforeLimit } = renderEdit(req.channels, req.sampleRate, req.edit, req.fixInputs);
        post({ id: req.id, type: 'render-edit', channels, limited, peakBeforeLimit }, buffers(channels));
        break;
      }
      case 'analyse': {
        const silence = detectSilence(req.channels, req.sampleRate);
        post({
          id: req.id,
          type: 'analyse',
          report: {
            peak: peak(req.channels),
            stereoWidth: stereoWidth(req.channels),
            leadingSilence: silence.leading,
            trailingSilence: silence.trailing,
            gaps: silence.gaps,
            endsAbruptly: endsAbruptly(req.channels, req.sampleRate),
          },
        });
        break;
      }
    }
  } catch (err) {
    post({ id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};

function post(res: DspResponse, transfer: Transferable[] = []) {
  ctx.postMessage(res, transfer);
}
