import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, Menu, app, desktopCapturer, dialog, ipcMain, powerSaveBlocker, session, shell } from 'electron';
import { findBrowser } from './browsers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const WATCH_MS = 1000;

// An AppImage points these at its own files, which would break VLC and the sound tools Synkro starts.
if (process.env.APPIMAGE) for (const name of ['LD_LIBRARY_PATH', 'GSETTINGS_SCHEMA_DIR']) delete process.env[name];
const ffmpeg = path.join(process.resourcesPath, 'ffmpeg', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
if (existsSync(ffmpeg)) process.env.SYNKRO_FFMPEG = ffmpeg;

let synkro = null; // the running server
let window = null;
let muteWhileCapturing = false;
let handedOver = false; // a Chrome or Edge window is in charge
let missing = 0;
let awake = null;

const origin = () => `http://localhost:${synkro.room.port}`;
const isOurs = (url) => { try { return new URL(url).origin === origin(); } catch { return false; } };

function focusWindow() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function openWindow() {
  window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 420,
    minHeight: 560,
    title: 'Synkro',
    backgroundColor: '#000000',
    icon: path.join(here, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false, // friends keep listening while the window is minimised
    },
  });
  const page = window.webContents;
  page.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  page.on('will-navigate', (event, url) => { if (!isOurs(url)) event.preventDefault(); });
  // The page objects to closing while it is sharing.
  page.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(window, {
      type: 'question', buttons: ['Stop and close', 'Keep sharing'], defaultId: 1, cancelId: 1,
      title: 'Synkro', message: 'Synkro is sharing sound', detail: 'Closing it stops the sound for everyone.',
    });
    if (choice === 0) event.preventDefault();
  });
  window.on('closed', () => { window = null; });
  return window.loadURL(`${origin()}/`);
}

function setUpPermissions() {
  const allowed = new Set(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write', 'speaker-selection']);
  session.defaultSession.setPermissionRequestHandler((contents, permission, done) =>
    done(allowed.has(permission) && isOurs(contents.getURL())));
  session.defaultSession.setPermissionCheckHandler((contents, permission, from) =>
    allowed.has(permission) && isOurs(from));
  // Windows lets an app record what the computer plays, so nobody has to pick a screen.
  session.defaultSession.setDisplayMediaRequestHandler(async (request, done) => {
    try {
      if (process.platform !== 'win32' || !isOurs(request.securityOrigin)) return done({});
      const [screen] = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      return done(screen ? { video: screen, audio: muteWhileCapturing ? 'loopbackWithMute' : 'loopback' } : {});
    } catch {
      return done({});
    }
  });
}

function setUpMessages() {
  const handle = (name, task) => ipcMain.handle(name, (event, ...args) => {
    if (!isOurs(event.senderFrame?.url)) throw new Error('Not allowed');
    return task(...args);
  });
  handle('prepare-capture', (mute) => { muteWhileCapturing = Boolean(mute); });
  // Only a real browser can capture its own tabs.
  handle('share-tab', () => {
    const browser = findBrowser();
    if (!browser) return false;
    const child = spawn(browser, [`--app=${origin()}/?share=tab`], { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
    handedOver = true;
    missing = 0;
    return true;
  });
}

function watch() {
  const { room } = synkro;
  // Take the room back once the browser window is gone. A refresh is shorter than this.
  missing = handedOver && !room.host ? missing + 1 : 0;
  if (missing >= 3 && window) {
    handedOver = false;
    missing = 0;
    window.loadURL(`${origin()}/`);
    focusWindow();
  }
  if (room.source && awake === null) awake = powerSaveBlocker.start('prevent-app-suspension');
  else if (!room.source && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
}

function fail(message) {
  dialog.showErrorBox('Synkro could not start', message);
  app.exit(1);
}

function crash(err) {
  console.error(err);
  synkro?.close(); // restores the speakers first
  synkro = null;
  fail(err?.message ?? String(err));
}

async function start() {
  const { startServer } = await import('./server/start.js');
  const { app: started, runningAt } = await startServer({ port: Number(process.env.PORT) || 3001 });
  if (runningAt) {
    fail('Synkro is already running on this computer. Close it there first, then open this app again.');
    return;
  }
  synkro = started;
  setUpPermissions();
  setUpMessages();
  setInterval(() => { if (synkro) watch(); }, WATCH_MS);
  await openWindow();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  process.on('uncaughtException', crash);
  process.on('unhandledRejection', crash);
  app.setAppUserModelId('app.synkro.desktop');
  Menu.setApplicationMenu(null);
  app.on('second-instance', focusWindow);
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { synkro?.close(); synkro = null; });
  app.whenReady().then(start); // not awaited here: Electron is only ready once this file has loaded
}
