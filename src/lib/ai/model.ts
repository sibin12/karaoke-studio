/**
 * The separation model. Facts below were checked against the actual file
 * (tensor names/shapes, size, SHA-256, CORS) — see README "AI karaoke".
 */
export interface SeparationModel {
  id: string;
  name: string;
  /** Original single-file model (provenance; the app loads the split pieces). */
  url: string;
  /** Split model manifest, relative to the site root (built by scripts/build-model.py). */
  manifestPath: string;
  /** Download size of each variant, for display before the manifest is fetched. */
  downloadBytes: { fp16: number; fp32: number };
  bytes: number;
  sha256: string;
  sampleRate: number;
  nFft: number;
  hop: number;
  /** Frequency bins the model sees (the top bin is dropped). */
  dimF: number;
  /** STFT frames per chunk. */
  dimT: number;
  /** UVR's level compensation for this model's output. */
  compensate: number;
  inputName: string;
  outputName: string;
  /** Which stem the model outputs; the other is mix − output. */
  primary: 'instrumental' | 'vocals';
  credit: string;
  license: string;
}

export const MDX_INST_HQ4: SeparationModel = {
  id: 'uvr-mdx-net-inst-hq4',
  name: 'UVR MDX-Net Inst HQ 4',
  url: 'https://huggingface.co/aaatmy/uvr-mdx-net-onnx/resolve/main/UVR-MDX-NET-Inst_HQ_4.onnx',
  manifestPath: 'models/mdx-inst-hq4/manifest.json',
  downloadBytes: { fp16: 29_600_000, fp32: 59_100_000 },
  bytes: 59_074_342,
  sha256: '3c4b5b9b05090fdf238f38ba5046813982d50e2a652e9cb3324ea79720c3c9c8',
  sampleRate: 44100,
  nFft: 5120,
  hop: 1024,
  dimF: 2560,
  dimT: 256,
  compensate: 1.019,
  inputName: 'input',
  outputName: 'output',
  primary: 'instrumental',
  credit: 'Model by Anjok07 & aufr33 (Ultimate Vocal Remover), MDX-Net architecture by Kuielab.',
  license: 'MIT (as stated in the UVR README; the weights have no separate licence file)',
};

/** Samples per model chunk: hop · (dimT − 1). */
export function chunkSamples(m: SeparationModel): number {
  return m.hop * (m.dimT - 1);
}

/** Samples discarded at each chunk edge (STFT edge effects). */
export function chunkTrim(m: SeparationModel): number {
  return m.nFft / 2;
}

/** Crossfade between neighbouring chunks (~0.37 s at 44.1 kHz). */
export const CROSSFADE_SAMPLES = 16384;
