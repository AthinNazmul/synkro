import { CHANNELS, SAMPLE_RATE } from './protocol.js';

const MELODY = [523.25, 659.25, 783.99, 1046.5];

/** A soft two-second, four-note loop, so people can check sound before the show. */
export function renderMelody() {
  const noteFrames = SAMPLE_RATE / 2;
  const pcm = Buffer.alloc(noteFrames * MELODY.length * CHANNELS * 2);
  let at = 0;
  for (const freq of MELODY) {
    for (let i = 0; i < noteFrames; i++) {
      const t = i / SAMPLE_RATE;
      const envelope = Math.min(1, t / 0.005) * Math.exp(-7 * t);
      const value = Math.round(Math.sin(2 * Math.PI * freq * t) * envelope * 0.35 * 32767);
      for (let c = 0; c < CHANNELS; c++) at = pcm.writeInt16LE(value, at);
    }
  }
  return pcm;
}

export function startTestTone({ onAudio, now }) {
  const loop = renderMelody();
  const bytesPerMs = (SAMPLE_RATE * CHANNELS * 2) / 1000;
  const started = now();
  let sent = 0;
  const timer = setInterval(() => {
    const due = Math.floor((now() - started) / 10) * 10 * bytesPerMs;
    while (sent < due) {
      const from = sent % loop.length;
      const to = Math.min(loop.length, from + due - sent);
      onAudio(loop.subarray(from, to));
      sent += to - from;
    }
  }, 20);
  return { stop: async () => clearInterval(timer) };
}
