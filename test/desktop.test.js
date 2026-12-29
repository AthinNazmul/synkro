import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { findBrowser } from '../desktop/browsers.js';
import { startServer } from '../server/start.js';

test('finds a browser that can share a tab', () => {
  const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const env = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' };
  assert.equal(findBrowser('win32', env, (file) => file === edge), edge);
  assert.equal(findBrowser('linux', { PATH: '/bin' }, (file) => file === '/snap/bin/chromium'), '/snap/bin/chromium');
  assert.equal(findBrowser('linux', { PATH: '/bin' }, () => false), null);
});

test('moves to the next port when taken, and notices a running Synkro', async () => {
  const other = http.createServer((req, res) => res.end('something else'));
  await new Promise((resolve) => other.listen(0, '0.0.0.0', resolve));
  const { port } = other.address();
  const options = { port, support: async () => ({ available: false }) };
  const { app } = await startServer(options);
  try {
    assert.ok(app.room.port > port);
    assert.deepEqual(await startServer({ ...options, port: app.room.port }), { runningAt: app.room.port });
  } finally {
    app.close();
    other.close();
  }
});
