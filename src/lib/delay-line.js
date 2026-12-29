/**
 * Remembers where the movie's sound was over the last few seconds, so the picture
 * can be shown exactly where the sound was `delay` ago. Play, pause and seek all
 * come out right without special cases.
 */
export class DelayLine {
  constructor(keepMs = 5000) {
    this.keepMs = keepMs;
    this.entries = [];
  }

  record(now, media, playing) {
    this.entries.push({ now, media, playing });
    while (this.entries.length > 2 && this.entries[1].now < now - this.keepMs) this.entries.shift();
  }

  at(time) {
    const { entries } = this;
    if (!entries.length) return null;
    if (time <= entries[0].now) return { media: entries[0].media, playing: false };
    let i = entries.length - 1;
    while (entries[i].now > time) i--;
    const from = entries[i];
    const next = entries[i + 1];
    const elapsed = (time - from.now) / 1000;
    if (!from.playing) return { media: from.media, playing: false };
    const media = next && next.media >= from.media && next.media - from.media < 1
      ? from.media + (next.media - from.media) * ((time - from.now) / (next.now - from.now))
      : from.media + elapsed;
    return { media, playing: true };
  }
}
