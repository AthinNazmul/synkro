const WINDOW = 16;

/**
 * Estimates the server's clock from ping round trips. The fastest round trip was
 * delayed least by the network, so it gives the most trustworthy offset; averaging
 * would mix in the slow, lopsided ones.
 */
export class Clock {
  constructor() { this.reset(); }

  reset() {
    this.samples = [];
    this.offset = null;
    this.rtt = null;
  }

  addSample(sent, server, received) {
    const rtt = received - sent;
    if (!(rtt >= 0) || !Number.isFinite(server)) return;
    this.samples.push({ rtt, offset: server - (sent + received) / 2 });
    if (this.samples.length > WINDOW) this.samples.shift();
    const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
    this.offset = best.offset;
    this.rtt = best.rtt;
  }

  get ready() { return this.samples.length >= 4; }

  /** Converts a server time to this device's performance.now() time. */
  toLocal(serverTime) { return serverTime - this.offset; }
}
