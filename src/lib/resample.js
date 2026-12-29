const HISTORY = 3;

/**
 * Turns each packet into exactly the number of samples asked for, without a seam
 * between packets. Asking for a few samples more or less nudges playback slower or
 * faster, which is how devices stay together as their sound cards drift.
 */
export class Resampler {
  constructor() { this.reset(); }

  reset() { this.history = [new Float32Array(HISTORY), new Float32Array(HISTORY)]; }

  /** interleaved: Int16Array of stereo samples. Returns [left, right] of outFrames each. */
  process(interleaved, outFrames) {
    const inFrames = interleaved.length / 2;
    const step = inFrames / outFrames;
    return this.history.map((history, channel) => {
      const x = new Float32Array(HISTORY + inFrames);
      x.set(history);
      for (let i = 0; i < inFrames; i++) x[HISTORY + i] = interleaved[i * 2 + channel] / 32768;
      this.history[channel] = x.slice(inFrames);

      if (step === 1) return x.slice(1, 1 + outFrames);
      const out = new Float32Array(outFrames);
      for (let i = 0; i < outFrames; i++) {
        const pos = 1 + i * step;
        const n = Math.floor(pos);
        const t = pos - n;
        const a = x[n - 1], b = x[n], c = x[n + 1], d = x[n + 2] ?? x[n + 1];
        out[i] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
      }
      return out;
    });
  }
}
