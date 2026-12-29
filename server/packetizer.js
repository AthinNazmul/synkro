import { BYTES_PER_FRAME, PACKET_BYTES, PACKET_MS, SAMPLE_RATE } from './protocol.js';

const MAX_SLEW_MS = 0.02; // per 20 ms packet = 0.1 %, far below what anyone can hear
const WINDOW_MS = 1000;

/**
 * Cuts a PCM byte stream into 20 ms packets stamped with a smooth capture time.
 *
 * Arrival times are jittery, so timestamps advance by sample count instead. The
 * sound card's clock and the server's clock drift apart slowly; the least-late
 * arrival in each window shows by how much, and timestamps are slewed to follow.
 */
export class Packetizer {
  constructor(onPacket) {
    this.onPacket = onPacket;
    this.reset();
  }

  reset() {
    this.pending = Buffer.alloc(0);
    this.nextTime = null;
    this.seq = 0;
    this.slew = 0;
    this.windowMin = Infinity;
    this.windowStart = 0;
  }

  push(chunk, now) {
    this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    const pendingMs = (this.pending.length / BYTES_PER_FRAME / SAMPLE_RATE) * 1000;
    const start = now - pendingMs;

    if (this.nextTime === null) {
      this.nextTime = start;
      this.windowStart = now;
    }
    const error = start - this.nextTime; // > 0: audio arrived later than the timeline expects
    if (error > 250 || error < -50) {
      // The source stalled or jumped; restart the timeline here.
      this.nextTime = start;
      this.slew = 0;
      this.windowMin = Infinity;
      this.windowStart = now;
    } else {
      this.windowMin = Math.min(this.windowMin, error);
      if (now - this.windowStart >= WINDOW_MS) {
        this.slew = Math.max(-MAX_SLEW_MS, Math.min(MAX_SLEW_MS, this.windowMin / 50));
        this.windowMin = Infinity;
        this.windowStart = now;
      }
    }

    let offset = 0;
    while (this.pending.length - offset >= PACKET_BYTES) {
      this.onPacket(this.seq++, this.nextTime, this.pending.subarray(offset, offset + PACKET_BYTES));
      this.nextTime += PACKET_MS + this.slew;
      offset += PACKET_BYTES;
    }
    if (offset) this.pending = Buffer.from(this.pending.subarray(offset));
  }
}
