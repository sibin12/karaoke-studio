/**
 * Split long audio into model-sized chunks and stitch the results back
 * together without seams.
 *
 * Each model chunk is `chunkSize` samples. The first and last `trim`
 * samples of every chunk output are unreliable (STFT edge effects) and are
 * discarded, as UVR does. On top of that, neighbouring chunks overlap by
 * `crossfade` samples inside the kept region and are blended with linear
 * weights, so model differences between chunks never produce a click.
 */
export interface ChunkPlan {
  chunkSize: number;
  trim: number;
  /** Kept samples per chunk: chunkSize - 2·trim. */
  keep: number;
  crossfade: number;
  /** Hop between chunk starts. */
  stride: number;
  /** Chunk start offsets in the padded signal (= start of its kept region in the original). */
  starts: number[];
  /** Length of the zero-padded signal fed to the model. */
  paddedLength: number;
  length: number;
}

export function planChunks(length: number, chunkSize: number, trim: number, crossfade: number): ChunkPlan {
  const keep = chunkSize - 2 * trim;
  if (keep <= 0) throw new Error('Chunk too small for its trim');
  const xf = Math.max(0, Math.min(crossfade, Math.floor(keep / 2)));
  const stride = keep - xf;
  const count = length <= keep ? 1 : 1 + Math.ceil((length - keep) / stride);
  const starts = Array.from({ length: count }, (_, i) => i * stride);
  return {
    chunkSize, trim, keep, crossfade: xf, stride, starts,
    paddedLength: starts[count - 1]! + chunkSize,
    length,
  };
}

/** Copy chunk `i` of a channel (zero-padded, `trim` zeros in front). */
export function readChunk(plan: ChunkPlan, channel: Float32Array, i: number): Float32Array {
  const out = new Float32Array(plan.chunkSize);
  const srcStart = plan.starts[i]! - plan.trim; // in original-sample coordinates
  const from = Math.max(0, srcStart);
  const to = Math.min(channel.length, srcStart + plan.chunkSize);
  if (to > from) out.set(channel.subarray(from, to), from - srcStart);
  return out;
}

/** Accumulates the kept part of each processed chunk with crossfade weights. */
export class ChunkAssembler {
  // Float32 is plenty for audio and halves the memory on long songs.
  private readonly acc: Float32Array[];
  private readonly weight: Float32Array;

  constructor(private readonly plan: ChunkPlan, channels: number) {
    this.acc = Array.from({ length: channels }, () => new Float32Array(plan.length));
    this.weight = new Float32Array(plan.length);
  }

  add(i: number, processed: readonly Float32Array[]): void {
    const { trim, keep, crossfade, starts, length } = this.plan;
    const base = starts[i]!;
    const first = i === 0;
    const last = i === starts.length - 1;
    for (let k = 0; k < keep; k += 1) {
      const pos = base + k;
      if (pos >= length) break;
      let w = 1;
      if (!first && k < crossfade) w = (k + 1) / (crossfade + 1);
      if (!last && k >= keep - crossfade) w = Math.min(w, (keep - k) / (crossfade + 1));
      this.weight[pos]! += w;
      processed.forEach((ch, c) => {
        this.acc[c]![pos]! += ch[trim + k]! * w;
      });
    }
  }

  /** Normalises in place and returns the result (no extra copy). */
  finish(): Float32Array[] {
    for (const a of this.acc) {
      for (let i = 0; i < a.length; i += 1) a[i] = this.weight[i]! > 0 ? a[i]! / this.weight[i]! : 0;
    }
    return this.acc;
  }
}
