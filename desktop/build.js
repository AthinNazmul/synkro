// Builds installers into ../release. Usage: node build.js linux | windows
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const build = path.join(here, 'build');
const TARGETS = { linux: { flag: '--linux', os: 'linux', ffmpeg: 'linux-x64', file: 'ffmpeg' }, windows: { flag: '--win', os: 'win', ffmpeg: 'win32-x64', file: 'ffmpeg.exe' } };
const target = TARGETS[process.argv[2]];
if (!target) { console.error('Usage: node build.js linux | windows'); process.exit(1); }

function run(args, cwd) {
  const { status } = spawnSync(process.execPath, args, { cwd, stdio: 'inherit' });
  if (status !== 0) process.exit(status ?? 1);
}

async function download(name) {
  const url = `https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/${name}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not download ${url}: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// The dashboard and server, with only the packages they need to run.
run([path.join(root, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'error'], root);
const app = path.join(build, 'app');
rmSync(app, { recursive: true, force: true });
mkdirSync(app, { recursive: true });
for (const name of ['server', 'dist']) cpSync(path.join(root, name), path.join(app, name), { recursive: true });
for (const name of ['main.js', 'preload.cjs', 'browsers.js', 'icon.png']) copyFileSync(path.join(here, name), path.join(app, name));
const { version, description, license, author, dependencies, homepage } = JSON.parse(readFileSync(path.join(root, 'package.json')));
writeFileSync(path.join(app, 'package.json'), JSON.stringify({
  name: 'synkro', productName: 'Synkro', version, description, license, author, type: 'module', main: 'main.js', dependencies,
  desktopName: 'synkro.desktop',
  homepage,
}, null, 2));
copyFileSync(path.join(root, 'package-lock.json'), path.join(app, 'package-lock.json'));
const npm = spawnSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: app, stdio: 'inherit', shell: process.platform === 'win32' });
if (npm.status !== 0) process.exit(1);

mkdirSync(path.join(build, 'resources'), { recursive: true });
copyFileSync(path.join(here, 'icon.png'), path.join(build, 'resources/icon.png'));

const ffmpeg = path.join(build, 'ffmpeg', target.os);
if (!existsSync(path.join(ffmpeg, target.file))) {
  mkdirSync(ffmpeg, { recursive: true });
  console.log('Downloading ffmpeg...');
  const [binary, licence, readme] = await Promise.all([download(`ffmpeg-${target.ffmpeg}.gz`), download(`${target.ffmpeg}.LICENSE`), download(`${target.ffmpeg}.README`)]);
  writeFileSync(path.join(ffmpeg, 'LICENSE.txt'), licence);
  writeFileSync(path.join(ffmpeg, 'README.txt'), readme);
  const partial = path.join(ffmpeg, 'partial');
  writeFileSync(partial, gunzipSync(binary));
  chmodSync(partial, 0o755);
  renameSync(partial, path.join(ffmpeg, target.file));
}

run([path.join(here, 'node_modules/electron-builder/cli.js'), target.flag, '--x64', '--publish', 'never'], here);
