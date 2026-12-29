import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Where VLC's own installer says it put VLC, for people who chose another folder. */
async function fromRegistry(env) {
  const reg = path.win32.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  const found = [];
  for (const hive of ['HKLM', 'HKCU']) {
    for (const view of ['/reg:64', '/reg:32']) {
      try {
        const { stdout } = await run(reg, ['query', `${hive}\\Software\\VideoLAN\\VLC`, '/v', 'InstallDir', view], { timeout: 3000, windowsHide: true });
        const dir = /InstallDir\s+REG_SZ\s+(.+)/.exec(stdout)?.[1].trim();
        if (dir) found.push(path.win32.join(dir, 'vlc.exe'));
      } catch { /* not there */ }
    }
  }
  return found;
}

export async function findVlc({ platform = process.platform, env = process.env, exists = existsSync, registry = fromRegistry } = {}) {
  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env.ProgramW6432, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.win32.join(env.LOCALAPPDATA, 'Programs')];
    const usual = roots.filter(Boolean).map((root) => path.win32.join(root, 'VideoLAN', 'VLC', 'vlc.exe'));
    const onPath = (env.PATH ?? env.Path ?? '').split(';').filter(Boolean).map((dir) => path.win32.join(dir, 'vlc.exe'));
    return [...usual, ...onPath].find(exists) ?? (await registry(env)).find(exists) ?? null;
  }
  const places = platform === 'darwin'
    ? ['/Applications/VLC.app/Contents/MacOS/VLC']
    : [...(env.PATH ?? '').split(':'), '/snap/bin', '/var/lib/flatpak/exports/bin'].filter(Boolean).map((dir) => path.posix.join(dir, 'vlc'));
  return places.find(exists) ?? null;
}

/** Opens VLC playing its sound early by the room delay, so its picture matches the earbuds. */
export function launchVlc(command, delayMs, env = process.env) {
  return spawn(command, [
    '--no-one-instance', '--no-video-title-show',
    `--audio-desync=${-delayMs}`,
    `--file-caching=${delayMs + 1400}`, `--network-caching=${delayMs + 1400}`, // it can only be early with sound in hand
  ], { env, stdio: 'ignore' });
}
