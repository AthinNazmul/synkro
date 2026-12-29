export function guessDeviceName(ua = navigator.userAgent) {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && globalThis.navigator?.maxTouchPoints > 1)) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  if (/Windows/.test(ua)) return 'Windows PC';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Linux/.test(ua)) return 'Linux PC';
  return 'Listener';
}

export function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(`synkro:${key}`)) ?? fallback; } catch { return fallback; }
}

export function save(key, value) {
  try { localStorage.setItem(`synkro:${key}`, JSON.stringify(value)); } catch { /* private browsing */ }
}

export function listenerId() {
  let id = load('id', null);
  if (!id) {
    // crypto.randomUUID is missing on plain-http pages, which is how phones connect.
    id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    save('id', id);
  }
  return id;
}
