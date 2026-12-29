import { existsSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { Media } from './media.js';
import { isSameOrigin, mayHost } from './network.js';
import { BYTES_PER_FRAME } from './protocol.js';
import { Room, cleanText, now } from './room.js';

const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const HEARTBEAT_MS = 10_000;
const MAX_MISSED = 3; // locked phones can be slow to answer
const HELLO_TIMEOUT_MS = 5000;
const MAX_BAD_CODES = 10; // per address per minute

const CSP = [
  "default-src 'self'", "img-src 'self' data:", "media-src 'self' blob:", "connect-src 'self' ws: wss:",
  "style-src 'self' 'unsafe-inline'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
].join('; ');

export async function createApp({ port, dist = DIST, ...roomOptions }) {
  const app = express();
  const server = http.createServer(app);
  const room = new Room({ port, ...roomOptions });
  await room.init();
  const media = new Media();

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({ 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    next();
  });
  app.get('/api/health', (req, res) => res.json({ app: 'synkro' }));
  app.use('/api/media', media.router());
  app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  app.use(express.static(dist, { index: false }));
  app.get(['/', '/join', '/j/:code'], (req, res) => {
    const page = path.join(dist, 'index.html');
    if (!existsSync(page)) return res.status(503).send('Synkro is not built yet. Run: npm run build');
    res.set('Cache-Control', 'no-cache');
    return res.sendFile(page);
  });
  app.use((req, res) => res.status(404).send('Not found'));
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    res.status(err.status ?? 500).send(err.status === 404 ? 'Not found' : 'Something went wrong');
  });

  const wss = new WebSocketServer({
    server, path: '/ws', maxPayload: 64 * 1024, perMessageDeflate: false,
    verifyClient: ({ req }) => isSameOrigin(req),
  });
  wss.on('error', () => {}); // the HTTP server reports listen errors

  const badCodes = new Map();
  const forget = setInterval(() => badCodes.clear(), 60_000);

  wss.on('connection', (ws, req) => {
    const address = req.socket.remoteAddress;
    const canHost = mayHost(req);
    let role = null;
    let listenerId = null;
    ws.missed = 0;
    ws.on('pong', () => { ws.missed = 0; });
    ws.on('error', () => {}); // 'close' always follows
    const helloTimer = setTimeout(() => { if (!role) ws.close(); }, HELLO_TIMEOUT_MS);

    const deny = (reason) => {
      ws.send(JSON.stringify({ type: 'denied', reason }));
      ws.close();
    };

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        const fromHost = role === 'host' && room.host === ws && room.source?.kind === 'browser';
        if (fromHost && data.length % BYTES_PER_FRAME === 0) room.pushAudio(data);
        return;
      }
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', sent: msg.sent, server: now() }));
      } else if (role === 'host') {
        if (room.host === ws) room.handleHost(ws, msg).catch((err) => console.error('Host request failed:', err));
      } else if (role === 'listener') {
        room.handleListener(listenerId, msg);
      } else if (msg.type === 'hello' && msg.role === 'host') {
        if (!canHost) return deny('not-host');
        role = 'host';
        room.setHost(ws);
      } else if (msg.type === 'hello' && msg.role === 'listener') {
        if ((badCodes.get(address) ?? 0) >= MAX_BAD_CODES) return deny('too-many-tries');
        const reason = room.addListener(ws, msg);
        if (reason) {
          if (reason === 'bad-code') badCodes.set(address, (badCodes.get(address) ?? 0) + 1);
          return deny(reason);
        }
        role = 'listener';
        listenerId = cleanText(msg.id, 64);
      }
    });

    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (role === 'host') room.dropHost(ws);
      if (role === 'listener') room.dropListener(ws, listenerId);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.missed >= MAX_MISSED) { ws.terminate(); continue; }
      ws.missed += 1;
      ws.ping();
    }
  }, HEARTBEAT_MS);

  const close = () => {
    clearInterval(heartbeat);
    clearInterval(forget);
    room.shutdownSync();
    media.close();
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    server.close();
  };
  return { server, room, media, close };
}
