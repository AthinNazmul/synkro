const RATE = 8000;
const SECONDS = 30; // Chrome ignores anything shorter than 5 s

/** A silent WAV file. */
export function silence(seconds = SECONDS) {
  const samples = RATE * seconds;
  const bytes = new Uint8Array(44 + samples).fill(128, 44); // 128 is silence in 8-bit sound
  const view = new DataView(bytes.buffer);
  const text = (at, value) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + samples, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
  text(36, 'data'); view.setUint32(40, samples, true);
  return bytes;
}

/**
 * Keeps Android from putting the page to sleep when the screen locks. Android only
 * spares pages that play a media element; Synkro's precisely timed sound does not
 * count. So a silent one plays alongside, which also gives lock-screen controls.
 */
export class LockScreen {
  constructor({ onPlay, onPause }) {
    Object.assign(this, { onPlay, onPause });
    this.element = null;
  }

  static get needed() { return /Android/.test(navigator.userAgent); }

  /** Must be called from a tap, like any sound. */
  start() {
    if (!this.element) {
      this.url = URL.createObjectURL(new Blob([silence()], { type: 'audio/wav' }));
      this.element = new Audio(this.url);
      this.element.loop = true;
      // Phone calls and other players pause the element itself, so follow that too.
      this.element.onpause = () => { if (this.wanted) { this.wanted = false; this.onPause(); } };
      this.element.onplay = () => { if (!this.wanted) { this.wanted = true; this.onPlay(); } };
      this.handle('play', () => this.element.play().catch(() => {}));
      this.handle('pause', () => this.element.pause());
    }
    this.wanted = true;
    this.element.play().catch(() => {}); // sound still works with the screen on
  }

  pause() {
    this.wanted = false;
    this.element?.pause();
  }

  describe(title) {
    if (!navigator.mediaSession || !window.MediaMetadata) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title, artist: 'Synkro', artwork: [{ src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
    });
  }

  handle(action, task) {
    try { navigator.mediaSession?.setActionHandler(action, task); } catch { /* not supported here */ }
  }

  stop() {
    if (!this.element) return;
    this.pause();
    this.handle('play', null);
    this.handle('pause', null);
    this.element.removeAttribute('src');
    URL.revokeObjectURL(this.url);
    this.element = null;
  }
}
