import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conversionArgs, parseStreams } from '../server/media.js';

const TEXT = `  Duration: 01:02:03.50, start: 0.000000, bitrate: 5000 kb/s
  Stream #0:0: Video: h264 (High), yuv420p(tv, bt709, progressive), 1920x1080, 24 fps
  Stream #0:1(eng): Audio: ac3, 48000 Hz, 5.1(side), fltp, 640 kb/s (default)
    Metadata:
      title           : Surround
  Stream #0:2(hin): Audio: eac3, 48000 Hz, stereo
  Stream #0:3(eng): Subtitle: subrip (srt)
  Stream #0:4[0x5](und): Subtitle: hdmv_pgs_subtitle
  Stream #0:5: Video: mjpeg (Baseline), yuvj420p(pc), 600x600 (attached pic)`;

test('file details are read from ffmpeg', () => {
  const info = parseStreams(TEXT);
  assert.equal(info.duration, 3723.5);
  assert.deepEqual(info.streams.map((s) => [s.index, s.type, s.language, s.title]), [
    [0, 'video', null, null], [1, 'audio', 'eng', 'Surround'], [2, 'audio', 'hin', null], [3, 'subtitle', 'eng', null], [4, 'subtitle', null, null],
  ]);
});

test('video is copied when browsers can show it, and re-encoded when not', () => {
  const codec = (text, hevc = false) => {
    const args = conversionArgs({ source: 's', dir: 'd', info: parseStreams(text), audio: 1, hevc, subtitles: [] });
    return args[args.indexOf('-c:v') + 1];
  };
  assert.equal(codec(TEXT), 'copy');
  assert.equal(codec(TEXT.replace('yuv420p(tv', 'yuv420p10le(tv')), 'libx264');
  assert.equal(codec(TEXT.replace('h264 (High)', 'mpeg4 (XviD)')), 'libx264');
  assert.equal(codec(TEXT.replace('h264 (High)', 'hevc (Main)')), 'libx264');
  assert.equal(codec(TEXT.replace('h264 (High)', 'hevc (Main)'), true), 'copy');
});
