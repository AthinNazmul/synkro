#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const dev = args.includes('--dev');
const wantedPort = Number(process.env.PORT) || 3001;

if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error(`Synkro needs Node.js 20 or newer (this is ${process.version}). Get it from https://nodejs.org`);
  process.exit(1);
}
if (args.includes('--help')) {
  console.log('Usage: synkro [--no-open]\n\n  --no-open   do not open the dashboard in a browser\n  PORT=3001   environment variable to choose the port');
  process.exit(0);
}

function newest(target) {
  const stat = statSync(target);
  if (!stat.isDirectory()) return stat.mtimeMs;
  return Math.max(0, ...readdirSync(target).map((name) => newest(path.join(target, name))));
}

function buildIfNeeded() {
  const built = path.join(root, 'dist/index.html');
  const inputs = ['src', 'public', 'index.html', 'vite.config.js'].map((p) => path.join(root, p)).filter(existsSync);
  if (existsSync(built) && (!inputs.length || statSync(built).mtimeMs >= Math.max(...inputs.map(newest)))) return;
  console.log('Preparing Synkro (first run only)...');
  const vite = path.join(root, 'node_modules/vite/bin/vite.js');
  const result = spawnSync(process.execPath, [vite, 'build', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) {
    console.error('Could not prepare Synkro. Try: npm install');
    process.exit(1);
  }
}

function openBrowser(url) {
  if (dev || args.includes('--no-open')) return;
  const [command, commandArgs] = {
    win32: ['cmd', ['/c', 'start', '', url]],
    darwin: ['open', [url]],
  }[process.platform] ?? ['xdg-open', [url]];
  const child = spawn(command, commandArgs, { stdio: 'ignore', detached: true });
  child.on('error', () => {}); // no desktop: the address is printed anyway
  child.unref();
}

if (!dev) buildIfNeeded();
const { startServer } = await import('../server/start.js');

let app;
try {
  const started = await startServer({ port: wantedPort, tries: dev ? 1 : 11 });
  if (started.runningAt) {
    console.log(`Synkro is already running at http://localhost:${started.runningAt}`);
    openBrowser(`http://localhost:${started.runningAt}`);
    process.exit(0);
  }
  app = started.app;
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const url = `http://localhost:${app.room.port}`;
console.log(`\n  Synkro is running.\n\n  Dashboard:  ${url}\n  Listeners:  ${app.room.joinUrl ?? 'connect this computer to Wi-Fi first'}\n\n  Press Ctrl+C to stop.\n`);
openBrowser(url);

const quit = (code) => { app.close(); process.exit(code); };
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => quit(0));
process.on('uncaughtException', (err) => { console.error(err); quit(1); }); // restores the speakers first
process.on('unhandledRejection', (err) => { console.error(err); quit(1); });
