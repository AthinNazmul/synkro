import os from 'node:os';

const VIRTUAL = /^(docker|br-|veth|virbr|vbox|vmnet|vmware|tun|tap|utun|wg|zt|tailscale|ham|lo)|vethernet|virtualbox|vmware|hyper-v|loopback|tailscale|zerotier/i;
const WIFI = /^(wl|wifi|wi-fi)|wireless|wlan|wi-fi/i;

/** IPv4 addresses other devices could use to reach this computer, best guess first. */
export function listAddresses(interfaces = os.networkInterfaces()) {
  const found = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      const isV4 = entry.family === 'IPv4' || entry.family === 4;
      if (!isV4 || entry.internal || entry.address.startsWith('169.254.')) continue;
      found.push({ name, address: entry.address, wifi: WIFI.test(name), virtual: VIRTUAL.test(name) });
    }
  }
  const real = found.filter((a) => !a.virtual);
  const isPrivate = (a) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
  const score = (a) => (a.wifi ? 2 : 0) + (isPrivate(a) ? 1 : 0);
  return (real.length ? real : found)
    .sort((a, b) => score(b) - score(a))
    .map(({ name, address, wifi }) => ({ name, address, wifi }));
}

export const isLoopback = (address = '') =>
  address === '::1' || /^(::ffff:)?127\./.test(address);

const hostnameOf = (hostHeader = '') => {
  try { return new URL(`http://${hostHeader}`).hostname; } catch { return ''; }
};

/** Pages on other sites must not be able to open a socket to us through the visitor's browser. */
export function isSameOrigin(req) {
  try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
}

/**
 * Only a browser on this very computer may host. The Host header check stops a
 * remote site that points its own domain name at 127.0.0.1 (DNS rebinding) and
 * anything arriving through a tunnel or reverse proxy.
 */
export function mayHost(req) {
  return isLoopback(req.socket.remoteAddress)
    && isSameOrigin(req)
    && ['localhost', '127.0.0.1', '[::1]'].includes(hostnameOf(req.headers.host));
}
