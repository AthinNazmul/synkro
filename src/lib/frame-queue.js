/** Holds copies of video frames until they are due. Frames must have a close() method. */
export class FrameQueue {
  constructor(limit = 90) {
    this.limit = limit;
    this.items = [];
  }

  /** Reserves the frame's place now, because copies can finish out of order. */
  add(at, pending) {
    const item = { at, frame: null, dropped: false };
    this.items.push(item);
    pending.then((frame) => {
      if (item.dropped) frame.close();
      else item.frame = frame;
    }, () => { this.items = this.items.filter((i) => i !== item); });
    while (this.items.length > this.limit) this.drop(this.items.shift());
  }

  drop(item) {
    item.dropped = true;
    item.frame?.close();
  }

  /** The newest finished frame that is due, or null when nothing new is. The caller owns it. */
  take(due) {
    let found = -1;
    for (let i = 0; i < this.items.length && this.items[i].at <= due; i++) if (this.items[i].frame) found = i;
    if (found < 0) return null;
    const passed = this.items.splice(0, found + 1);
    const { frame } = passed.pop();
    passed.forEach((item) => this.drop(item));
    return frame;
  }

  clear() {
    this.items.forEach((item) => this.drop(item));
    this.items = [];
  }
}
