import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { createApp } from '../server/app.js';
import { listAddresses } from '../server/network.js';
import { HEADER_BYTES, PACKET_BYTES } from '../server/protocol.js';

let app;
let port;
const captures = [];

before(async () => {
  app = await createApp({
    port: 0,
    support: async () => ({ available: true, tool: 'fake' }),
    startSystem: async (options) => {
      const capture = { options, stopped: false, stop: async () => { capture.stopped = true; }, stopSync() { capture.stopped = true; } };
      captures.push(capture);
      return capture;
    },
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  port = app.server.address().port;
});
after(() => app.close());

/** A socket that keeps everything it receives, so tests never miss a message. */
function connect({ origin = `http://127.0.0.1:${port}`, host } = {}) {
  const headers = host ? { host } : {};
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin, headers });
  const seen = [];
  const audio = [];
  const waiting = [];
  ws.on('message', (data, binary) => {
    if (binary) { audio.push(data); return; }
    seen.push(JSON.parse(data));
    for (const w of [...waiting]) w();
  });
  const until = (match) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out; saw ${JSON.stringify(seen).slice(0, 400)}`)), 3000);
    const check = () => {
      const i = seen.findIndex(match);
      if (i < 0) return;
      clearTimeout(timer);
      waiting.splice(waiting.indexOf(check), 1);
      resolve(seen.splice(0, i + 1).at(-1));
    };
    waiting.push(check);
    check();
  });
  return {
    ws, audio, until, send: (m) => ws.send(JSON.stringify(m)),
    opened: new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); }),
  };
}
const open = async (hello, options) => {
  const c = connect(options);
  await c.opened;
  c.send({ type: 'hello', ...hello });
  return c;
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('sockets from other websites are refused', async () => {
  await assert.rejects(connect({ origin: 'https://evil.example' }).opened, /401/);
});

test('a page reached under another host name cannot host', async () => {
  const c = await open({ role: 'host' }, { origin: 'http://evil.example', host: 'evil.example' });
  assert.equal((await c.until((m) => m.type === 'denied')).reason, 'not-host');
});

test('listeners need the code, and cannot control the room or inject sound', async () => {
  const host = await open({ role: 'host' });
  const { code } = await host.until((m) => m.type === 'host-state');
  const wrong = await open({ role: 'listener', code: 'NOPE22', id: 'w' });
  assert.equal((await wrong.until((m) => m.type === 'denied')).reason, 'bad-code');

  const a = await open({ role: 'listener', code: code.toLowerCase(), id: 'a', name: 'Ana' });
  const b = await open({ role: 'listener', code, id: 'b', name: 'Ben' });
  await a.until((m) => m.type === 'state');
  await b.until((m) => m.type === 'state');
  host.send({ type: 'start', kind: 'browser', label: 'Film' });
  await b.until((m) => m.live);

  a.ws.send(Buffer.alloc(PACKET_BYTES));
  a.send({ type: 'stop' });
  a.send({ type: 'new-code' });
  await pause(100);
  assert.equal(b.audio.length, 0);
  assert.equal(app.room.source.kind, 'browser');
  assert.equal(app.room.code, code);

  host.ws.send(Buffer.alloc(PACKET_BYTES * 2));
  await pause(100);
  assert.equal(b.audio.length, 2);
  assert.equal(b.audio[0].length, HEADER_BYTES + PACKET_BYTES);

  host.send({ type: 'remove', id: 'a' });
  assert.equal((await a.until((m) => m.type === 'denied')).reason, 'removed');
  const again = await open({ role: 'listener', code, id: 'a' });
  assert.equal((await again.until((m) => m.type === 'denied')).reason, 'removed');

  host.send({ type: 'new-code' });
  assert.equal((await b.until((m) => m.type === 'denied')).reason, 'code-changed');
  host.ws.close();
  await pause(50);
  assert.equal(app.room.source, null, 'a page-fed source ends with the page');
});

test('a dashboard refresh keeps computer sound going; quick restarts leave one capture', async () => {
  const host = await open({ role: 'host' });
  await host.until((m) => m.type === 'host-state');
  for (let i = 0; i < 3; i++) host.send({ type: 'start', kind: 'system' });
  await pause(100);
  assert.equal(captures.length, 3);
  assert.equal(captures.filter((c) => !c.stopped).length, 1);
  host.ws.close();
  await pause(50);
  const back = await open({ role: 'host' });
  assert.equal((await back.until((m) => m.type === 'host-state')).live, true);
  back.send({ type: 'stop' });
  await back.until((m) => m.type === 'host-state' && !m.live);
  assert.ok(captures.every((c) => c.stopped));
  back.ws.close();
});

test('malformed messages are ignored', async () => {
  const c = connect();
  await c.opened;
  for (const raw of ['nope', 'null', '[]', '{"type":"hello","role":"listener","code":{},"id":[]}']) c.ws.send(raw);
  await c.until((m) => m.type === 'denied');
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200);
});

test('guessing codes is rate limited', async () => {
  let reason;
  for (let i = 0; i < 12; i++) {
    const c = await open({ role: 'listener', code: 'WRONG2', id: 'g' });
    reason = (await c.until((m) => m.type === 'denied')).reason;
  }
  assert.equal(reason, 'too-many-tries');
});

test('real Wi-Fi is preferred to virtual adapters', () => {
  const v4 = (address) => [{ family: 'IPv4', internal: false, address }];
  const names = (i) => listAddresses(i).map((a) => a.name);
  assert.deepEqual(names({ docker0: v4('172.17.0.1'), eth0: v4('10.0.0.2'), wlp2s0: v4('192.168.1.5') }), ['wlp2s0', 'eth0']);
  assert.deepEqual(names({ 'vEthernet (WSL)': v4('172.20.0.1'), 'Wi-Fi': v4('192.168.1.7') }), ['Wi-Fi']);
  assert.deepEqual(names({ en0: v4('192.168.1.8'), utun3: v4('100.64.0.1') }), ['en0']);
});

test('only the host page may hand over files', async () => {
  const post = (headers) => fetch(`http://127.0.0.1:${port}/api/media`, { method: 'POST', body: 'x', headers });
  assert.equal((await post({})).status, 403);
  assert.equal((await post({ origin: 'https://evil.example' })).status, 403);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/media/abc/video.mp4`)).status, 404);
});
