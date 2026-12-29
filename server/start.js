import { createApp } from './app.js';
import { cleanUpSilentSink } from './system-audio.js';

async function isSynkro(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) });
    return (await res.json()).app === 'synkro';
  } catch {
    return false;
  }
}

const listen = (server, port) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, '0.0.0.0', () => { server.off('error', reject); resolve(); });
});

/** Starts on the first free port. Returns { app }, or { runningAt } if Synkro is already open. */
export async function startServer({ port: wanted, tries = 11, ...options }) {
  for (let port = wanted; ; port++) {
    if (await isSynkro(port)) return { runningAt: port };
    const app = await createApp({ port, ...options });
    try {
      await listen(app.server, port);
      await cleanUpSilentSink();
      return { app };
    } catch (err) {
      app.close();
      if (err.code !== 'EADDRINUSE' || port >= wanted + tries - 1) {
        throw new Error(`Could not start on port ${port}: ${err.message}`);
      }
    }
  }
}
