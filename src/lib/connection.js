import { Clock } from './clock.js';

const FAST_PINGS = 10;

/** A WebSocket that reconnects by itself and keeps the clock in sync. */
export class Connection {
  constructor({ hello, onMessage, onAudio, onStatus }) {
    Object.assign(this, { hello, onMessage, onAudio, onStatus });
    this.clock = new Clock();
    this.closed = false;
    this.retry = 0;
    this.open();
  }

  open() {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${scheme}://${location.host}/ws`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.lastHeard = performance.now();

    ws.onopen = () => {
      this.clock.reset(); // the server may have restarted with a new clock
      this.send({ type: 'hello', ...this.hello() });
      this.pings = 0;
      this.ping();
    };
    ws.onmessage = ({ data }) => {
      const received = performance.now();
      this.lastHeard = received;
      if (typeof data !== 'string') { this.onAudio?.(data, received); return; }
      const msg = JSON.parse(data);
      if (msg.type === 'pong') {
        this.clock.addSample(msg.sent, msg.server, received);
        return;
      }
      if (msg.type === 'denied' || msg.type === 'replaced') this.close();
      else if (msg.type === 'state' || msg.type === 'host-state') {
        this.retry = 0;
        this.onStatus('connected');
      }
      this.onMessage(msg);
    };
    ws.onclose = () => {
      clearTimeout(this.pingTimer);
      if (this.closed || this.ws !== ws) return;
      this.onStatus('reconnecting');
      this.retryTimer = setTimeout(() => this.open(), Math.min(5000, 300 * 2 ** this.retry++));
    };
  }

  ping() {
    clearTimeout(this.pingTimer);
    if (performance.now() - this.lastHeard > 8000) { this.reconnect(); return; }
    this.send({ type: 'ping', sent: performance.now() });
    this.pingTimer = setTimeout(() => this.ping(), ++this.pings < FAST_PINGS ? 100 : 2000);
  }

  /** Drops a dead link at once: phones often do not notice that Wi-Fi went away. */
  reconnect() {
    if (this.closed) return;
    clearTimeout(this.pingTimer);
    clearTimeout(this.retryTimer);
    const old = this.ws;
    old.onclose = null;
    old.onmessage = null;
    old.onopen = null;
    old.close();
    this.onStatus('reconnecting');
    this.retryTimer = setTimeout(() => this.open(), 300);
  }

  send(message) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  sendAudio(buffer) {
    // Falling far behind means something is wrong; old audio is worthless by then.
    if (this.ws.readyState === WebSocket.OPEN && this.ws.bufferedAmount < 200_000) this.ws.send(buffer);
  }

  close() {
    this.closed = true;
    clearTimeout(this.pingTimer);
    clearTimeout(this.retryTimer);
    this.ws.close();
  }
}
