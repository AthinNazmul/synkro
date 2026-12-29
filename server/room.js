import { randomInt } from 'node:crypto';
import QRCode from 'qrcode';
import { WebSocket } from 'ws';
import { listAddresses } from './network.js';
import { Packetizer } from './packetizer.js';
import { encodePacket } from './protocol.js';
import { startPlayerAudio, startSystemAudio, systemAudioSupport } from './system-audio.js';
import { startTestTone } from './test-tone.js';
import { findVlc, launchVlc } from './vlc.js';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const MAX_BUFFERED_BYTES = 200_000; // about one second of audio
const MAX_LISTENERS = 50;
const HOST_GRACE_MS = 10_000;
const BROWSER_ART = ['tab', 'file', 'mic', 'computer', 'vlc'];
const DELAYS = { min: 80, max: 2000, initial: 300 };

export const now = () => performance.now();
export const cleanText = (value, max) =>
  (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '');
export const makeCode = () =>
  Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

const send = (ws, message) => {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
};
const finite = (value, max) => (Number.isFinite(value) ? Math.max(0, Math.min(max, Math.round(value))) : 0);

export class Room {
  constructor({ port, startSystem = startSystemAudio, support = systemAudioSupport }) {
    this.port = port;
    this.startSystem = startSystem;
    this.support = support;
    this.code = makeCode();
    this.host = null;
    this.monitor = false;
    this.listeners = new Map(); // id -> { ws, id, name, stats }
    this.removed = new Set();
    this.delayMs = DELAYS.initial;
    this.source = null; // { kind, art, label }
    this.capture = null;
    this.streamId = 0;
    this.address = null;
    this.addresses = listAddresses();
    this.system = { available: false };
    this.queue = Promise.resolve();
    this.packetizer = new Packetizer((seq, time, pcm) => this.broadcast(encodePacket(seq, this.streamId, time, pcm)));
    this.networkTimer = setInterval(() => this.refreshNetwork(), 5000);
    this.networkTimer.unref();
  }

  async init() {
    this.system = await this.support();
    this.vlc = await findVlc();
  }

  // ---- state ----------------------------------------------------------------

  get joinUrl() {
    const known = this.addresses.some((a) => a.address === this.address);
    const address = known ? this.address : this.addresses[0]?.address;
    return address ? `http://${address}:${this.port}/j/${this.code}` : null;
  }

  publicState() {
    return {
      type: 'state',
      live: Boolean(this.source),
      label: this.source?.label ?? null,
      art: this.source?.art ?? null,
      delayMs: this.delayMs,
      hostOnline: Boolean(this.host),
    };
  }

  async hostState() {
    const url = this.joinUrl;
    if (url !== this.qrFor) {
      this.qr = url && await QRCode.toDataURL(url, { margin: 2, width: 480, errorCorrectionLevel: 'M' });
      this.qrFor = url;
    }
    return {
      ...this.publicState(),
      type: 'host-state',
      code: this.code,
      joinUrl: url,
      qr: this.qr,
      addresses: this.addresses,
      source: this.source,
      system: this.system.available,
      vlc: Boolean(this.vlc),
      platform: process.platform,
      listeners: [...this.listeners.values()].map(({ id, name, stats }) => ({ id, name, ...stats })),
    };
  }

  async updateHost() {
    if (this.host) send(this.host, await this.hostState());
  }

  updateAll() {
    const state = this.publicState();
    for (const listener of this.listeners.values()) send(listener.ws, state);
    return this.updateHost();
  }

  refreshNetwork() {
    const next = listAddresses();
    if (JSON.stringify(next) === JSON.stringify(this.addresses)) return;
    this.addresses = next;
    this.updateHost();
  }

  // ---- audio ----------------------------------------------------------------

  broadcast(packet) {
    for (const { ws } of this.listeners.values()) this.sendAudio(ws, packet);
    if (this.monitor && this.host) this.sendAudio(this.host, packet);
  }

  sendAudio(ws, packet) {
    // Skip a device that cannot keep up, rather than letting its backlog grow.
    if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < MAX_BUFFERED_BYTES) ws.send(packet);
  }

  pushAudio(chunk) {
    if (this.source && chunk.length) this.packetizer.push(chunk, now());
  }

  /** Start and stop run one at a time, so quick clicks cannot leave two captures running. */
  exclusive(task) {
    const result = this.queue.then(task);
    this.queue = result.catch(() => {});
    return result;
  }

  start({ kind, label, silent, art }) {
    return this.exclusive(async () => {
      await this.endCapture();
      this.packetizer.reset();
      this.streamId += 1;
      const stream = this.streamId;
      const onAudio = (chunk) => { if (stream === this.streamId) this.pushAudio(chunk); };

      const onError = (err) => {
        if (stream !== this.streamId) return;
        send(this.host, { type: 'error', message: err.message });
        this.stop();
      };

      if (kind === 'vlc') {
        if (!this.vlc || !this.system.available) throw new Error('Synkro could not find VLC on this computer.');
        this.source = { kind, art: 'vlc', label: 'VLC' };
        try {
          this.capture = await startPlayerAudio({
            tool: this.system.tool,
            launch: (env) => launchVlc(this.vlc, this.delayMs, env),
            onAudio,
            onError,
            onExit: () => { if (stream === this.streamId) this.stop(); },
          });
        } catch (err) {
          this.source = null;
          this.updateAll();
          throw err;
        }
      } else if (kind === 'system') {
        if (!this.system.available) throw new Error('One-click capture is not available on this computer.');
        this.source = { kind, art: 'computer', label: 'Computer sound' };
        try {
          this.capture = await this.startSystem({ tool: this.system.tool, silent: Boolean(silent), onAudio, onError });
        } catch (err) {
          this.source = null;
          this.updateAll();
          throw err;
        }
      } else if (kind === 'test') {
        this.source = { kind, art: 'test', label: 'Test sound' };
        this.capture = startTestTone({ onAudio, now });
      } else if (kind === 'browser') {
        this.source = { kind, art: BROWSER_ART.includes(art) ? art : 'computer', label: cleanText(label, 80) || 'Shared sound' };
      } else {
        throw new Error('Unknown sound source.');
      }
      await this.updateAll();
    });
  }

  stop() {
    return this.exclusive(async () => {
      await this.endCapture();
      await this.updateAll();
    });
  }

  async endCapture() {
    const capture = this.capture;
    this.capture = null;
    this.source = null;
    this.player?.kill();
    this.player = null;
    await capture?.stop();
  }

  // ---- host -----------------------------------------------------------------

  setHost(ws) {
    clearTimeout(this.hostTimer);
    const previous = this.host;
    this.host = ws;
    this.monitor = false;
    if (previous) {
      send(previous, { type: 'replaced' });
      previous.close();
      if (this.source?.kind === 'browser') this.stop();
    }
    this.updateAll();
  }

  dropHost(ws) {
    if (this.host !== ws) return;
    this.host = null;
    this.monitor = false;
    if (this.source?.kind === 'browser') this.stop(); // its audio came from that page
    else this.updateAll();
    // A page refresh is fine; a closed dashboard must not keep broadcasting unseen.
    this.hostTimer = setTimeout(() => { if (!this.host) this.stop(); }, HOST_GRACE_MS);
    this.hostTimer.unref();
  }

  async handleHost(ws, msg) {
    switch (msg.type) {
      case 'start':
        try {
          await this.start(msg);
        } catch (err) {
          send(ws, { type: 'error', message: err.message });
        }
        break;
      case 'stop':
        await this.stop();
        break;
      case 'open-vlc': // where Synkro cannot capture VLC itself, the browser shares its sound
        if (this.vlc) {
          const stream = this.streamId;
          this.player = launchVlc(this.vlc, this.delayMs)
            .on('error', () => send(ws, { type: 'error', message: 'VLC could not be opened.' }))
            .on('exit', () => { if (stream === this.streamId && this.source) this.stop(); });
        }
        break;
      case 'find-vlc': // it may have been installed since Synkro started
        this.vlc = await findVlc();
        if (!this.vlc) send(ws, { type: 'error', message: 'VLC was not found yet. Finish installing it, then try again.' });
        await this.updateHost();
        break;
      case 'delay':
        if (Number.isFinite(msg.ms)) {
          this.delayMs = Math.round(Math.max(DELAYS.min, Math.min(DELAYS.max, msg.ms)));
          await this.updateAll();
        }
        break;
      case 'monitor':
        this.monitor = Boolean(msg.on);
        break;
      case 'address':
        if (this.addresses.some((a) => a.address === msg.address)) {
          this.address = msg.address;
          await this.updateHost();
        }
        break;
      case 'remove': {
        const listener = this.listeners.get(msg.id);
        if (listener) {
          this.removed.add(msg.id);
          this.disconnect(listener, 'removed');
          await this.updateHost();
        }
        break;
      }
      case 'new-code':
        this.code = makeCode();
        this.removed.clear();
        for (const listener of this.listeners.values()) this.disconnect(listener, 'code-changed');
        await this.updateHost();
        break;
      default:
    }
  }

  // ---- listeners --------------------------------------------------------------

  /** Returns a reason when the listener may not join. */
  addListener(ws, { code, id, name }) {
    if (cleanText(code, 12).toUpperCase() !== this.code) return 'bad-code';
    const cleanId = cleanText(id, 64);
    if (!cleanId) return 'bad-code';
    if (this.removed.has(cleanId)) return 'removed';
    const existing = this.listeners.get(cleanId);
    if (!existing && this.listeners.size >= MAX_LISTENERS) return 'full';
    this.listeners.set(cleanId, { ws, id: cleanId, name: cleanText(name, 40) || 'Listener', stats: {} });
    if (existing) {
      send(existing.ws, { type: 'denied', reason: 'elsewhere' });
      existing.ws.close();
    }
    send(ws, this.publicState());
    this.updateHost();
    return null;
  }

  dropListener(ws, id) {
    if (this.listeners.get(id)?.ws !== ws) return;
    this.listeners.delete(id);
    this.updateHost();
  }

  disconnect(listener, reason) {
    this.listeners.delete(listener.id);
    send(listener.ws, { type: 'denied', reason });
    listener.ws.close();
  }

  handleListener(id, msg) {
    const listener = this.listeners.get(id);
    if (!listener) return;
    if (msg.type === 'name') {
      listener.name = cleanText(msg.name, 40) || listener.name;
      this.updateHost();
    } else if (msg.type === 'stats') {
      listener.stats = {
        playing: Boolean(msg.playing),
        rtt: finite(msg.rtt, 10_000),
        behind: finite(msg.behind, 10_000),
        gaps: finite(msg.gaps, 1_000_000),
      };
      this.updateHost();
    }
  }

  // ---- shutdown -----------------------------------------------------------------

  /** Must finish synchronously: it also runs while the process is exiting. */
  shutdownSync() {
    clearInterval(this.networkTimer);
    clearTimeout(this.hostTimer);
    if (this.capture?.stopSync) this.capture.stopSync();
    else this.capture?.stop();
    this.capture = null;
    this.source = null;
  }
}

