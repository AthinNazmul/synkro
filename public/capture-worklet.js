/* Collects audio on the audio thread and hands it over as 20 ms of 16-bit stereo. */
const FRAMES = 960;

class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Int16Array(FRAMES * 2);
    this.filled = 0;
  }

  process([input]) {
    const left = input[0];
    const right = input[1] ?? left;
    const frames = left ? left.length : 128; // nothing connected yet: send silence
    for (let i = 0; i < frames; i++) {
      for (const channel of [left, right]) {
        const s = channel ? Math.max(-1, Math.min(1, channel[i])) : 0;
        this.samples[this.filled++] = s * 32767;
      }
      if (this.filled === this.samples.length) {
        this.port.postMessage(this.samples.buffer, [this.samples.buffer]);
        this.samples = new Int16Array(FRAMES * 2);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('capture', Capture);
