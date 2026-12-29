import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Packetizer } from '../server/packetizer.js';
import { Clock } from '../src/lib/clock.js';
import { FrameQueue } from '../src/lib/frame-queue.js';
import { DelayLine } from '../src/lib/delay-line.js';
import { Resampler } from '../src/lib/resample.js';
import { toVtt } from '../src/lib/subtitles.js';

test('timestamps stay smooth and follow a drifting sound card', () => {
  const times = [];
  const packetizer = new Packetizer((seq, time) => times.push(time));
  const chunk = Buffer.alloc(480 * 4);
  let realTime = 0;
  for (let i = 0; i < 60_000; i++) { // ten minutes of 10 ms chunks from a clock 100 ppm slow
    realTime += 10 * 1.0001;
    packetizer.push(chunk, realTime + Math.random() * 15);
  }
  const steps = times.slice(1).map((t, i) => t - times[i]);
  assert.ok(Math.max(...steps) < 20.03 && Math.min(...steps) > 19.97);
  const lag = realTime - (times.at(-1) + 20);
  assert.ok(Math.abs(lag) < 25, `timeline is ${lag} ms off after ten minutes`);
});

test('a stalled source restarts the timeline', () => {
  const times = [];
  const packetizer = new Packetizer((seq, time) => times.push(time));
  packetizer.push(Buffer.alloc(3840), 1000);
  packetizer.push(Buffer.alloc(3840), 5000);
  assert.deepEqual(times, [980, 4980]);
});

test('the clock trusts the fastest round trip', () => {
  const clock = new Clock();
  for (const [up, down] of [[2, 2], [90, 3], [5, 60], [40, 1]]) clock.addSample(100, 100 + up + 5000, 100 + up + down);
  assert.ok(clock.ready);
  assert.equal(clock.offset, 5000);
});

test('stretching keeps a tone continuous across packets', () => {
  const resampler = new Resampler();
  const sizes = [960, 963, 957, 960, 962, 882];
  let n = 0;
  const heard = [];
  for (const size of sizes) {
    const packet = new Int16Array(1920);
    for (let i = 0; i < 960; i++, n++) packet[i * 2] = packet[i * 2 + 1] = 16000 * Math.sin(2 * Math.PI * 440 * n / 48000);
    const [left] = resampler.process(packet, size);
    assert.equal(left.length, size);
    heard.push(...left);
  }
  const biggestStep = Math.max(...heard.slice(10).map((v, i) => Math.abs(v - heard[i + 9])));
  assert.ok(biggestStep < 0.0325, `step of ${biggestStep}`); // a clean 440 Hz tone never moves faster
});

test('the picture repeats what the sound did, one delay later', () => {
  const line = new DelayLine();
  for (let t = 0; t <= 3000; t += 40) {
    const playing = t >= 1000 && t < 2000;
    line.record(t, playing ? (t - 1000) / 1000 : t < 1000 ? 0 : 1, playing);
  }
  assert.deepEqual(line.at(900), { media: 0, playing: false });
  assert.ok(Math.abs(line.at(1500).media - 0.5) < 0.001);
  assert.equal(line.at(2500).playing, false);
  assert.equal(line.at(2500).media, 1);
});

test('SRT subtitles become WebVTT', () => {
  assert.equal(toVtt('\uFEFF1\r\n00:00:01,500 --> 00:00:02,000\r\nHi, you'), 'WEBVTT\n\n1\n00:00:01.500 --> 00:00:02.000\nHi, you');
});

test('frames come out when due, and every skipped one is released', async () => {
  const queue = new FrameQueue(5);
  const closed = [];
  const frame = (id) => ({ id, close: () => closed.push(id) });
  for (let id = 1; id <= 6; id++) queue.add(id * 10, Promise.resolve(frame(id)));
  await null;
  await null;
  assert.equal(queue.take(15), null);
  assert.equal(queue.take(45).id, 4);
  assert.equal(queue.take(45), null);
  queue.clear();
  assert.deepEqual(closed.sort(), [1, 2, 3, 5, 6]);
});

test('the silent sound that keeps Android awake is a valid, long enough WAV', async () => {
  const { silence } = await import('../src/lib/lock-screen.js');
  const bytes = silence();
  const view = new DataView(bytes.buffer);
  assert.equal(String.fromCharCode(...bytes.slice(0, 4), ...bytes.slice(8, 12)), 'RIFFWAVE');
  assert.equal(view.getUint32(4, true), bytes.length - 8);
  assert.ok(view.getUint32(40, true) / view.getUint32(28, true) > 5);
  assert.ok(bytes.slice(44).every((v) => v === 128));
});
