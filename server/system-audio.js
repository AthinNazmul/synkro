import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { CHANNELS, SAMPLE_RATE } from './protocol.js';

const run = promisify(execFile);
// LC_ALL: pactl's output is translated otherwise. PULSE_LATENCY_MSEC: ffmpeg gets sound in 2 s bursts without it.
const env = { ...process.env, LC_ALL: 'C', PULSE_LATENCY_MSEC: '20' };
const SILENT_SINK = 'synkro_silent'; // stands in for the speakers
const PLAYER_SINK = 'synkro_player'; // receives one media player only
const FOLLOW_MS = 3000;

const pactl = async (...args) => (await run('pactl', args, { env, timeout: 5000 })).stdout.trim();

async function commandExists(name) {
  try {
    await run(name, ['--version'], { timeout: 3000 });
    return true;
  } catch (err) {
    return err.code !== 'ENOENT';
  }
}

/**
 * One-click capture of everything the computer plays. Only Linux (PulseAudio or
 * PipeWire) exposes this without a driver; on Windows and macOS the browser's own
 * share dialog does the job, so the dashboard uses that instead.
 */
export async function systemAudioSupport() {
  if (process.platform !== 'linux') return { available: false };
  try {
    await pactl('info');
  } catch {
    return { available: false };
  }
  if (await commandExists('parec')) return { available: true, tool: 'parec' };
  if (await commandExists('ffmpeg')) return { available: true, tool: 'ffmpeg' };
  return { available: false };
}

async function defaultSink() {
  const match = /^Default Sink: (.+)$/m.exec(await pactl('info'));
  if (!match) throw new Error('No sound output was found on this computer.');
  return match[1];
}

const parseModules = (list) =>
  list.split('\n').filter((l) => /sink_name=synkro_(silent|player)\b/.test(l)).map((l) => l.split('\t')[0]);

/** Removes virtual outputs left behind if Synkro was killed mid-broadcast. */
export async function cleanUpSilentSink() {
  if (process.platform !== 'linux') return;
  try {
    for (const id of parseModules(await pactl('list', 'short', 'modules'))) await pactl('unload-module', id);
  } catch { /* no PulseAudio here: nothing to clean */ }
}

async function movePlayingApps(target) {
  const inputs = (await pactl('list', 'short', 'sink-inputs')).split('\n').filter(Boolean);
  for (const line of inputs) {
    await pactl('move-sink-input', line.split('\t')[0], target).catch(() => {});
  }
}

const loadSink = (name) => pactl('load-module', 'module-null-sink', `sink_name=${name}`, 'sink_properties=device.description=Synkro');

/** Sends sound to a virtual output so the speakers stay quiet while it is captured. */
async function silenceSpeakers() {
  await cleanUpSilentSink();
  const previous = await defaultSink();
  const moduleId = await loadSink(SILENT_SINK);
  try {
    await pactl('set-default-sink', SILENT_SINK);
    await movePlayingApps(SILENT_SINK);
  } catch (err) {
    await pactl('unload-module', moduleId).catch(() => {});
    throw err;
  }
  return {
    async restore() {
      await pactl('set-default-sink', previous).catch(() => {});
      await movePlayingApps(previous);
      await pactl('unload-module', moduleId).catch(() => {});
    },
    restoreSync() {
      for (const args of [['set-default-sink', previous], ['unload-module', moduleId]]) {
        try { execFileSync('pactl', args, { env, timeout: 2000 }); } catch { /* shutting down */ }
      }
    },
  };
}

function captureArgs(tool, device) {
  if (tool === 'parec') {
    return [`--device=${device}`, '--format=s16le', `--rate=${SAMPLE_RATE}`, `--channels=${CHANNELS}`,
      '--latency-msec=20', '--raw', '--client-name=Synkro'];
  }
  return ['-hide_banner', '-loglevel', 'error', '-f', 'pulse', '-fragment_size', '3840', '-i', device,
    '-ac', String(CHANNELS), '-ar', String(SAMPLE_RATE), '-flush_packets', '1', '-f', 's16le', 'pipe:1'];
}

/** Records what an output plays, restarting if the recorder dies. */
function record({ tool, sink, onAudio, onError }) {
  let child = null;
  let stopped = false;
  let failures = 0;
  const open = () => {
    const proc = spawn(tool, captureArgs(tool, `${sink}.monitor`), { env, stdio: ['ignore', 'pipe', 'pipe'] });
    child = proc;
    let stderr = '';
    let finished = false;
    const finish = (reason) => {
      if (finished) return;
      finished = true;
      if (stopped || child !== proc) return; // stopped or replaced on purpose
      if (++failures <= 3) setTimeout(() => { if (!stopped && child === proc) open(); }, 500);
      else onError(new Error(`Could not capture this computer's sound. ${reason}`.trim()));
    };
    proc.stdout.on('data', (chunk) => {
      failures = 0;
      if (!stopped && child === proc) onAudio(chunk);
    });
    proc.stderr.on('data', (d) => { stderr = (stderr + d).slice(-300); });
    proc.on('error', (err) => finish(err.message));
    proc.on('close', () => finish(stderr.trim()));
  };
  open();
  return {
    follow(next) {
      if (stopped || next === sink) return;
      sink = next;
      const old = child;
      open();
      old.kill();
    },
    stop() {
      stopped = true;
      child?.kill();
    },
  };
}

export async function startSystemAudio({ tool, silent, onAudio, onError }) {
  const speakers = silent ? await silenceSpeakers() : null;
  const recorder = record({ tool, sink: speakers ? SILENT_SINK : await defaultSink(), onAudio, onError });
  // Follow the user when they plug in headphones or switch outputs.
  const timer = speakers ? null : setInterval(() => {
    defaultSink().then(recorder.follow, () => {}); // sound server restarting: try again next time
  }, FOLLOW_MS);
  const halt = () => {
    clearInterval(timer);
    recorder.stop();
  };
  return {
    async stop() { halt(); await speakers?.restore(); },
    stopSync() { halt(); speakers?.restoreSync(); },
  };
}

/** Runs a media player whose sound goes to Synkro alone; other apps are not shared. */
export async function startPlayerAudio({ tool, launch, onAudio, onError, onExit }) {
  await cleanUpSilentSink();
  const moduleId = await loadSink(PLAYER_SINK);
  const recorder = record({ tool, sink: PLAYER_SINK, onAudio, onError });
  const player = launch({ ...process.env, PULSE_SINK: PLAYER_SINK });
  let stopped = false;
  const ended = () => { if (!stopped) onExit(); };
  player.on('error', ended);
  player.on('exit', ended);
  const halt = () => {
    stopped = true;
    recorder.stop();
    player.kill();
  };
  return {
    async stop() { halt(); await pactl('unload-module', moduleId).catch(() => {}); },
    stopSync() {
      halt();
      try { execFileSync('pactl', ['unload-module', moduleId], { env, timeout: 2000 }); } catch { /* shutting down */ }
    },
  };
}
