import { existsSync } from 'node:fs';
import path from 'node:path';

const WINDOWS = [['Google', 'Chrome', 'Application', 'chrome.exe'], ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
  ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe']];
const LINUX = ['google-chrome', 'google-chrome-stable', 'microsoft-edge', 'microsoft-edge-stable', 'chromium', 'chromium-browser', 'brave-browser'];

/** The first installed browser that can share the sound of a single tab. */
export function findBrowser(platform = process.platform, env = process.env, exists = existsSync) {
  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
    return WINDOWS.flatMap((parts) => roots.map((root) => path.win32.join(root, ...parts))).find(exists) ?? null;
  }
  const dirs = [...(env.PATH ?? '').split(':'), '/usr/bin', '/snap/bin'].filter(Boolean);
  return LINUX.flatMap((name) => dirs.map((dir) => path.posix.join(dir, name))).find(exists) ?? null;
}
