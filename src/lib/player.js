import { Resampler } from './resample.js';

const HEADER_BYTES = 16;
const STREAM_RATE = 48000;
const REANCHOR_S = 0.08; // further off than this: jump instead of gliding
const DEADBAND_S = 0.001;
const MAX_NUDGE = 3; // samples per 20 ms packet, about 0.3 %
const START_MARGIN_S = 0.005;
const SAFETY_MS = 15; // spare time on top of the slowest recent packets
const FADE_FRAMES = 240;

/**
 * Plays timestamped packets so that every device's sound reaches the ear together:
 * at capture time + room delay, started early by however long this device's own
 * output (Bluetooth above all) takes.
 */
export class Player {
  constructor(clock) {
    this.clock = clock;
    this.ctx = null;
    this.delayMs = 300;
    this.advanceMs = 0; // earbud delay measured by the listener
    this.volume = 1;
    this.bass = 0;
    this.paused = false;
    this.resampler = new Resampler();
    this.recent = [];
    this.stats = { gaps: 0, behind: 0, packets: 0 };
    this.floorMs = 0;
    this.transits = [];
    this.resetTimeline();
  }

  get running() { return this.ctx?.state === 'running'; }

  /** Must be called from a tap or click: browsers keep sound off until then. */
  async start(onStateChange) {
    this.paused = false;
    if (!this.ctx) {
      // Plays even when an iPhone's ring switch is on silent, where supported.
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
      const Context = window.AudioContext ?? window.webkitAudioContext;
      try {
        this.ctx = new Context({ sampleRate: STREAM_RATE, latencyHint: 'interactive' });
      } catch {
        this.ctx = new Context();
      }
      this.input = this.ctx.createGain();
      this.bassNode = this.ctx.createBiquadFilter();
      this.bassNode.type = 'lowshelf';
      this.bassNode.frequency.value = 150;
      this.volumeNode = this.ctx.createGain();
      // Stops boosted bass or volume from distorting.
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -2;
      this.limiter.knee.value = 0;
      this.limiter.ratio.value = 20;
      this.limiter.attack.value = 0.002;
      this.limiter.release.value = 0.1;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.input.connect(this.bassNode).connect(this.volumeNode);
      this.route();
      this.analyser.connect(this.ctx.destination);
      this.setVolume(this.volume);
      this.setBass(this.bass);
      this.ctx.onstatechange = () => {
        this.resetTimeline();
        onStateChange?.(this.ctx.state);
      };
    }
    await this.ctx.resume();
    this.resetTimeline();
  }

  /** Pauses on this device only. */
  pause() {
    this.paused = true;
    for (const { source } of this.recent) { try { source.stop(); } catch { /* already over */ } }
    this.recent = [];
    this.ctx?.suspend().catch(() => {});
  }

  resume() {
    if (!this.paused && this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') this.ctx.resume().catch(() => {});
  }

  stop() {
    if (this.ctx) this.ctx.onstatechange = null;
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.resetTimeline();
    this.recent = [];
  }

  /** The limiter colours and delays sound slightly, so it is only used when boosting. */
  route() {
    const boosting = this.volume > 1 || this.bass > 0;
    if (!this.ctx || this.boosting === boosting && this.routed === this.ctx) return;
    this.volumeNode.disconnect();
    this.limiter.disconnect();
    if (boosting) this.volumeNode.connect(this.limiter).connect(this.analyser);
    else this.volumeNode.connect(this.analyser);
    this.boosting = boosting;
    this.routed = this.ctx;
  }

  setVolume(volume) {
    this.volume = volume;
    if (!this.ctx) return;
    this.route();
    this.volumeNode.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.02);
  }

  setBass(db) {
    this.bass = db;
    if (!this.ctx) return;
    this.route();
    this.bassNode.gain.setTargetAtTime(db, this.ctx.currentTime, 0.02);
  }

  setDelay(ms) {
    if (ms === this.delayMs) return;
    this.delayMs = ms;
    this.replay();
  }

  setAdvance(ms) {
    if (ms === this.advanceMs) return;
    this.advanceMs = ms;
    this.replay();
  }

  resetTimeline() {
    this.nextFrame = null;
    this.error = 0;
    this.mapping = null;
    this.stream = null;
    this.lastSeq = null;
    this.resampler.reset();
  }

  /** Timing changed: cancel what is queued and schedule it again at its new time. */
  replay() {
    if (!this.running || !this.clock.ready) return;
    const queued = this.recent;
    this.recent = [];
    this.nextFrame = null;
    this.error = 0;
    this.lastSeq = null;
    this.resampler.reset();
    for (const { source } of queued) { try { source.stop(); } catch { /* already over */ } }
    for (const { packet } of queued) this.schedule(packet);
  }

  receive(data, received) {
    const view = new DataView(data);
    const packet = {
      seq: view.getUint32(0, true),
      stream: view.getUint32(4, true),
      time: view.getFloat64(8, true),
      samples: new Int16Array(data, HEADER_BYTES),
    };
    if (!this.running || !this.clock.ready) return;
    if (packet.stream !== this.stream) {
      this.resetTimeline();
      this.stream = packet.stream;
      this.transits = [];
      this.floorMs = 0;
    }
    this.trackNetwork(received - this.clock.toLocal(packet.time));
    this.schedule(packet);
  }

  /** How soon after capture this device can reliably play, given its network. */
  trackNetwork(transit) {
    this.transits.push(transit);
    if (this.transits.length > 250) this.transits.shift();
    if (this.stats.packets++ % 25 && this.transits.length > 5) return;
    const sorted = [...this.transits].sort((a, b) => a - b);
    const needed = sorted[Math.floor((sorted.length - 1) * 0.97)] + SAFETY_MS;
    this.floorMs = needed > this.floorMs ? needed : Math.max(needed, this.floorMs - 0.5);
  }

  /** Context time minus performance time, for sound leaving the device now. */
  measureMapping() {
    const plain = this.ctx.currentTime - performance.now() / 1000;
    const assumed = plain - (this.ctx.outputLatency || this.ctx.baseLatency || 0);
    let measured = assumed;
    const stamp = this.ctx.getOutputTimestamp?.();
    if (stamp?.performanceTime > 0 && stamp.contextTime > 0) {
      const value = stamp.contextTime - stamp.performanceTime / 1000;
      if (value < plain + 0.02 && value > plain - 1) measured = value; // some browsers report nonsense
    }
    if (this.mapping === null || Math.abs(measured - this.mapping) > 0.05) this.mapping = measured;
    else this.mapping += (measured - this.mapping) * 0.05;
    return { plain, mapping: this.mapping };
  }

  schedule(packet) {
    const { ctx } = this;
    const rate = ctx.sampleRate;
    const { plain, mapping } = this.measureMapping();
    const local = this.clock.toLocal(packet.time);
    const wanted = mapping + (local + this.delayMs - this.advanceMs) / 1000;
    const earliest = plain + (local + this.floorMs) / 1000;
    const target = Math.max(wanted, earliest);
    this.stats.behind = Math.max(0, (target - wanted) * 1000);

    let outFrames = Math.round((packet.samples.length / 2) * (rate / STREAM_RATE));
    const contiguous = this.nextFrame !== null && packet.seq === this.lastSeq + 1;
    let fadeIn = false;
    if (contiguous) {
      const error = target - this.nextFrame / rate;
      this.error += (error - this.error) * 0.1;
      if (Math.abs(error) > REANCHOR_S) this.nextFrame = null;
      else if (Math.abs(this.error) > DEADBAND_S) {
        outFrames += Math.max(-MAX_NUDGE, Math.min(MAX_NUDGE, Math.round(this.error * rate * 0.05)));
      }
    } else {
      if (this.nextFrame !== null) this.stats.gaps += 1;
      this.nextFrame = null;
    }
    this.lastSeq = packet.seq;

    if (this.nextFrame === null) {
      this.nextFrame = Math.round(target * rate);
      this.error = 0;
      this.resampler.reset();
      fadeIn = true;
    }
    if (this.nextFrame / rate < ctx.currentTime + START_MARGIN_S) {
      // Too late to play. Start afresh with the next packet.
      this.stats.gaps += fadeIn ? 0 : 1;
      this.nextFrame = null;
      return;
    }

    const channels = this.resampler.process(packet.samples, outFrames);
    if (fadeIn) {
      for (const channel of channels) {
        for (let i = 0; i < FADE_FRAMES && i < outFrames; i++) channel[i] *= i / FADE_FRAMES;
      }
    }
    const buffer = ctx.createBuffer(2, outFrames, rate);
    channels.forEach((data, i) => buffer.getChannelData(i).set(data));
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.input);
    source.start(this.nextFrame / rate);
    this.nextFrame += outFrames;

    const entry = { packet, source };
    this.recent.push(entry);
    source.onended = () => { this.recent = this.recent.filter((e) => e !== entry); };
  }
}
