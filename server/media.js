import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import express from 'express';
import { isLoopback, mayHost } from './network.js';

const COPYABLE_VIDEO = ['h264', 'vp9', 'av1'];
const TEXT_SUBTITLES = ['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text'];
const SPARE_BYTES = 1e9;

const languages = new Intl.DisplayNames(['en'], { type: 'language' });
function languageName(code) {
  try { return code && languages.of(code); } catch { return code; }
}

export function cacheRoot() {
  const base = {
    win32: process.env.LOCALAPPDATA,
    darwin: path.join(os.homedir(), 'Library', 'Caches'),
  }[process.platform] ?? process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache');
  return path.join(base, 'synkro');
}

const isRunning = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };

function run(command, args, onStdout) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stdout.on('data', (d) => onStdout?.(String(d)));
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-60_000); });
  const done = new Promise((resolve) => {
    child.on('error', () => resolve({ code: -1, stderr }));
    child.on('close', (code) => resolve({ code, stderr }));
  });
  return { child, done };
}

async function findFfmpeg() {
  const candidates = [process.env.SYNKRO_FFMPEG, 'ffmpeg']; // the desktop app brings its own
  try { candidates.push(createRequire(import.meta.url)('ffmpeg-static')); } catch { /* optional */ }
  for (const command of candidates.filter(Boolean)) {
    if ((await run(command, ['-version']).done).code === 0) return command;
  }
  return null;
}

/** Reads ffmpeg's own description of a file, which saves needing ffprobe as well. */
export function parseStreams(text) {
  const time = /Duration: (\d+):(\d+):([\d.]+)/.exec(text);
  const streams = [];
  for (const line of text.split('\n')) {
    const match = /Stream #0:(\d+)(?:\[\w+\])?(?:\((\w+)\))?: (Video|Audio|Subtitle): (\w+)(.*)/.exec(line);
    if (match) {
      const [, index, language, type, codec, rest] = match;
      if (rest.includes('(attached pic)')) continue;
      streams.push({
        index: Number(index), type: type.toLowerCase(), codec, title: null,
        language: language && language !== 'und' ? language : null,
        standard: /yuvj?420p[(,\s]/.test(rest),
      });
      continue;
    }
    const title = /^\s+title\s+: (.+)$/.exec(line);
    if (title && streams.length) streams.at(-1).title ??= title[1].trim();
  }
  return { duration: time ? time[1] * 3600 + time[2] * 60 + Number(time[3]) : null, streams };
}

export function conversionArgs({ source, dir, info, audio, hevc, subtitles }) {
  const video = info.streams.find((s) => s.type === 'video');
  const args = ['-y', '-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-i', source];
  if (video) {
    args.push('-map', `0:${video.index}`);
    // Copying is many times faster than re-encoding, and loses nothing.
    if (video.codec === 'hevc' && hevc) args.push('-c:v', 'copy', '-tag:v', 'hvc1');
    else if (COPYABLE_VIDEO.includes(video.codec) && (video.codec !== 'h264' || video.standard)) args.push('-c:v', 'copy');
    else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-vf', "scale='trunc(min(1920,iw)/2)*2':-2,format=yuv420p");
  }
  args.push('-map', `0:${audio}`, '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', '192k',
    '-movflags', '+faststart', '-progress', 'pipe:1', path.join(dir, 'video.mp4'));
  for (const s of subtitles) args.push('-map', `0:${s.index}`, '-c:s', 'webvtt', path.join(dir, `${s.index}.vtt`));
  return args;
}

/** Converts files the browser cannot play. Holds one at a time and deletes it afterwards. */
export class Media {
  constructor(root = path.join(cacheRoot(), 'media')) {
    this.dir = path.join(root, String(process.pid));
    this.item = null;
    try { // files left behind by a crash can be gigabytes
      for (const name of readdirSync(root)) {
        if (/^\d+$/.test(name) && !isRunning(Number(name))) rmSync(path.join(root, name), { recursive: true, force: true });
      }
    } catch { /* first run */ }
  }

  async receive(req, hevc) {
    this.clear();
    this.ffmpeg ??= await findFfmpeg();
    if (!this.ffmpeg) throw new Error('The browser cannot play this file, and ffmpeg is needed to convert it. Install ffmpeg, or play the file in VLC.');
    const id = randomBytes(12).toString('hex');
    const dir = path.join(this.dir, id);
    mkdirSync(dir, { recursive: true });
    const size = Number(req.headers['content-length']) || 0;
    const { bavail, bsize } = await statfs(dir);
    if (bavail * bsize < size * 2.2 + SPARE_BYTES) {
      rmSync(dir, { recursive: true, force: true });
      throw new Error('There is not enough free disk space to convert this file. Play it in VLC instead.');
    }
    const item = { id, dir, hevc, source: path.join(dir, 'source'), state: 'copying', progress: 0, subtitles: [] };
    this.item = item;
    try {
      await pipeline(req, createWriteStream(item.source));
    } catch (err) {
      if (this.item === item) this.clear();
      throw err;
    }
    if (this.item !== item) throw new Error('Cancelled.');
    const { stderr } = await run(this.ffmpeg, ['-hide_banner', '-protocol_whitelist', 'file', '-i', item.source]).done;
    item.info = parseStreams(stderr);
    item.tracks = item.info.streams.filter((s) => s.type === 'audio');
    if (!item.tracks.length) {
      this.clear();
      throw new Error('No sound was found in this file.');
    }
    this.convert(item, item.tracks[0].index);
    return id;
  }

  async convert(item, audio) {
    item.child?.kill();
    Object.assign(item, { state: 'converting', progress: 0, audio });
    const wanted = item.subtitles.length ? [] : item.info.streams.filter((s) => s.type === 'subtitle' && TEXT_SUBTITLES.includes(s.codec));
    for (const subtitles of wanted.length ? [wanted, []] : [[]]) { // a broken subtitle must not cost the film
      const { child, done } = run(this.ffmpeg, conversionArgs({ ...item, audio, subtitles }), (text) => {
        const at = /out_time_us=(\d+)/.exec(text);
        if (at && item.info.duration) item.progress = Math.min(0.99, at[1] / 1e6 / item.info.duration);
      });
      item.child = child;
      try { os.setPriority(child.pid, 10); } catch { /* only a courtesy to other apps */ }
      const { code } = await done;
      if (this.item !== item || item.child !== child) return;
      if (code === 0) {
        if (subtitles.length) item.subtitles = subtitles;
        Object.assign(item, { state: 'ready', progress: 1 });
        return;
      }
    }
    item.state = 'failed';
  }

  status() {
    const { id, state, progress, tracks = [], subtitles, audio } = this.item;
    const name = (s, i) => [s.title, languageName(s.language)].filter(Boolean).join(', ') || `Track ${i + 1}`;
    return {
      id, state, progress, audio,
      tracks: tracks.map((s, i) => ({ index: s.index, name: name(s, i) })),
      subtitles: subtitles.map((s, i) => ({ index: s.index, name: name(s, i) })),
    };
  }

  clear() {
    const { item } = this;
    this.item = null;
    item?.child?.kill();
    if (item) rmSync(item.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }

  close() {
    this.clear();
    rmSync(this.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }

  router() {
    const router = express.Router();
    const change = (req, res, next) => (mayHost(req) ? next() : res.status(403).json({ error: 'Not allowed.' }));
    const read = (req, res, next) => (isLoopback(req.socket.remoteAddress) ? next() : res.status(403).end());
    const current = (req, res, next) => (this.item?.id === req.params.id ? next() : res.status(404).json({ error: 'This file is no longer open.' }));

    router.post('/', change, (req, res) => {
      this.receive(req, req.query.hevc === '1').then(
        (id) => res.json({ id }),
        (err) => { if (!res.headersSent && !res.destroyed) res.status(422).json({ error: err.message }); },
      );
    });
    router.get('/:id', read, current, (req, res) => res.set('Cache-Control', 'no-store').json(this.status()));
    router.post('/:id/audio/:index', change, current, (req, res) => {
      const index = Number(req.params.index);
      if (!this.item.tracks?.some((t) => t.index === index)) return res.status(400).json({ error: 'No such track.' });
      this.convert(this.item, index);
      return res.json({});
    });
    router.delete('/:id', change, current, (req, res) => { this.clear(); res.json({}); });
    router.get('/:id/:file', read, current, (req, res) => {
      const { file } = req.params;
      if (!/^(video\.mp4|\d+\.vtt)$/.test(file) || !existsSync(path.join(this.item.dir, file))) return res.status(404).end();
      return res.set('Cache-Control', 'no-store').sendFile(file, { root: this.item.dir, dotfiles: 'allow' }, () => {});
    });
    return router;
  }
}
