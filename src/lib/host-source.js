const RATE = 48000;

export class SourceError extends Error {}

/** Feeds a browser audio source to `onPcm` in 20 ms pieces, from the audio thread. */
export class BrowserSource {
  constructor(onPcm) { this.onPcm = onPcm; }

  async open() {
    try {
      this.ctx = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
      await this.ctx.audioWorklet.addModule('/capture-worklet.js');
      await this.ctx.resume();
    } catch {
      await this.close();
      throw new SourceError('This browser cannot share sound. Please open Synkro in Chrome or Edge.');
    }
    this.node = new AudioWorkletNode(this.ctx, 'capture', { numberOfInputs: 1, outputChannelCount: [1] });
    this.node.port.onmessage = ({ data }) => this.onPcm(data);
    this.node.connect(this.ctx.destination); // it outputs silence, but must be connected to run
    return this;
  }

  connectElement(element) {
    this.ctx.createMediaElementSource(element).connect(this.node);
  }

  connectStream(stream, onEnded) {
    this.stream = stream;
    try {
      this.ctx.createMediaStreamSource(stream).connect(this.node);
    } catch {
      throw new SourceError('This browser cannot share that sound. Please open Synkro in Chrome or Edge.');
    }
    stream.getAudioTracks()[0].addEventListener('ended', onEnded);
  }

  async close() {
    this.stream?.getTracks().forEach((track) => track.stop());
    if (this.node) this.node.port.onmessage = null;
    if (this.ctx && this.ctx.state !== 'closed') await this.ctx.close();
  }
}

const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

/** The Windows app records the computer directly, with no share window. */
async function recordComputer(mute) {
  await window.synkroDesktop.prepareCapture(mute);
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 1 }, audio: RAW });
  } catch { /* explained below */ }
  if (stream?.getAudioTracks().length) return stream;
  stream?.getTracks().forEach((track) => track.stop());
  throw new SourceError(window.synkroDesktop.platform === 'linux'
    ? "Synkro could not reach this computer's sound. Install the package pulseaudio-utils, then open Synkro again."
    : "Synkro could not record this computer's sound. Check that a speaker or headphones are connected.");
}

export async function pickShared(kind, { mute = false } = {}) {
  if (kind === 'computer' && window.synkroDesktop) return recordComputer(mute);
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new SourceError('This browser cannot share sound. Please open Synkro in Chrome or Edge.');
  }
  const wholeComputer = kind === 'computer';
  let stream;
  let controller;
  if (!wholeComputer && window.CaptureController) {
    // Stay on the dashboard, where the matched picture is, instead of jumping to the tab.
    controller = new CaptureController();
    try { controller.setFocusBehavior('focus-capturing-application'); } catch { /* older browser */ }
  }
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      ...(controller && { controller }),
      video: wholeComputer
        ? { displaySurface: 'monitor', frameRate: 1 }
        : { displaySurface: 'browser', frameRate: { ideal: 30, max: 30 }, width: { max: 1920 }, height: { max: 1080 } },
      // A tab's own sound would play ahead of the matched picture and sound.
      audio: { ...RAW, suppressLocalAudioPlayback: !wholeComputer },
      systemAudio: wholeComputer ? 'include' : 'exclude',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
      monitorTypeSurfaces: wholeComputer ? 'include' : 'exclude',
    });
  } catch (err) {
    if (err.name === 'NotAllowedError' || err.name === 'AbortError') return null; // cancelled
    throw new SourceError('The browser could not start sharing. Please try again.');
  }
  if (!stream.getAudioTracks().length) {
    stream.getTracks().forEach((track) => track.stop());
    throw new SourceError(wholeComputer
      ? 'No sound was shared. In the share window choose "Entire screen" and switch on "Also share system audio". If there is no such switch, share a browser tab instead.'
      : 'No sound was shared. Pick a tab and switch on "Also share tab audio".');
  }
  return stream;
}

export async function listInputs() {
  try {
    // Device names stay hidden until microphone permission is given.
    const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
    probe.getTracks().forEach((track) => track.stop());
  } catch {
    throw new SourceError('Synkro needs microphone permission to list the sound inputs on this computer.');
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'audioinput').map((d) => ({ id: d.deviceId, label: d.label || 'Sound input' }));
}

export async function openInput(deviceId) {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { ...RAW, channelCount: { ideal: 2 }, deviceId: { exact: deviceId } },
    });
  } catch {
    throw new SourceError('That sound input could not be opened. It may be in use or unplugged.');
  }
}
