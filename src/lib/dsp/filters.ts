/** Second-order IIR (biquad) coefficients, normalised so a0 = 1. */
export interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** Butterworth (Q = 1/√2) low-pass, RBJ Audio EQ Cookbook. */
export function lowpass(cutoffHz: number, sampleRate: number): Biquad {
  const fc = Math.min(Math.max(cutoffHz, 1), sampleRate * 0.49);
  const w0 = (2 * Math.PI * fc) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  return {
    b0: (1 - cos) / 2 / a0,
    b1: (1 - cos) / a0,
    b2: (1 - cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

/** Run a biquad over `input` (Direct Form II transposed). */
export function biquad(input: Float32Array, c: Biquad, output = new Float32Array(input.length)): Float32Array {
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < input.length; i += 1) {
    const x = input[i]!;
    const y = c.b0 * x + z1;
    z1 = c.b1 * x - c.a1 * y + z2;
    z2 = c.b2 * x - c.a2 * y;
    output[i] = y;
  }
  return output;
}

/**
 * Zero-phase filtering (forward, then backward). Because there is no phase
 * shift, `x - filtfilt(x)` is an exact complementary filter — which is what
 * lets Basic Karaoke cancel the centre above a cutoff without smearing bass.
 * The ends are padded with an odd reflection to avoid start-up transients.
 */
export function filtfilt(input: Float32Array, c: Biquad, padLength = 1024): Float32Array {
  const n = input.length;
  if (n === 0) return new Float32Array(0);
  const pad = Math.min(padLength, n - 1);
  const ext = new Float32Array(n + 2 * pad);
  const first = input[0]!;
  const last = input[n - 1]!;
  for (let i = 0; i < pad; i += 1) {
    ext[i] = 2 * first - input[pad - i]!;
    ext[pad + n + i] = 2 * last - input[n - 2 - i]!;
  }
  ext.set(input, pad);

  biquad(ext, c, ext);
  ext.reverse();
  biquad(ext, c, ext);
  ext.reverse();
  return ext.slice(pad, pad + n);
}
