import type { BasicKaraokeOptions } from '../dsp/basicKaraoke';
import type { EditDecision } from '../dsp/edit';
import type { Peaks } from '../media/peaks';

export interface TrackReport {
  peak: number;
  stereoWidth: number;
  leadingSilence: number;
  trailingSilence: number;
  gaps: { start: number; end: number }[];
  endsAbruptly: boolean;
}

export type DspRequest =
  | { id: number; type: 'peaks'; channels: Float32Array[]; sampleRate: number; buckets: number }
  | { id: number; type: 'wav'; channels: Float32Array[]; sampleRate: number; bitDepth: 16 | 24 }
  | { id: number; type: 'basic-karaoke'; channels: Float32Array[]; sampleRate: number; options: BasicKaraokeOptions }
  | {
      id: number;
      type: 'render-edit';
      channels: Float32Array[];
      sampleRate: number;
      edit: EditDecision;
      /** Audio needed by portion fixes, keyed by fix id. */
      fixInputs: Record<string, Float32Array[]>;
    }
  | { id: number; type: 'analyse'; channels: Float32Array[]; sampleRate: number };

export type DspResponse =
  | { id: number; type: 'peaks'; peaks: Peaks }
  | { id: number; type: 'wav'; wav: ArrayBuffer }
  | { id: number; type: 'basic-karaoke'; instrumental: Float32Array[]; vocals: Float32Array[] }
  | { id: number; type: 'render-edit'; channels: Float32Array[]; limited: boolean; peakBeforeLimit: number }
  | { id: number; type: 'analyse'; report: TrackReport }
  | { id: number; type: 'error'; message: string };
