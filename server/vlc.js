import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const PLACES = {
  win32: [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean).map((p) => path.join(p, 'VideoLAN', 'VLC', 'vlc.exe')),
  darwin: ['/Applications/VLC.app/Contents/MacOS/VLC'],
};

export function findVlc() {
  const places = PLACES[process.platform]
    ?? [...(process.env.PATH ?? '').split(':'), '/snap/bin', '/var/lib/flatpak/exports/bin'].filter(Boolean).map((dir) => path.join(dir, 'vlc'));
  return places.find(existsSync) ?? null;
}

/** Opens VLC playing its sound early by the room delay, so its picture matches the earbuds. */
export function launchVlc(command, delayMs, env = process.env) {
  return spawn(command, [
    '--no-one-instance', '--no-video-title-show',
    `--audio-desync=${-delayMs}`,
    `--file-caching=${delayMs + 1400}`, `--network-caching=${delayMs + 1400}`, // it can only be early with sound in hand
  ], { env, stdio: 'ignore' });
}
