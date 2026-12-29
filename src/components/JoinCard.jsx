import React, { useState } from 'react';

export function JoinCard({ room, send }) {
  const [copied, setCopied] = useState(false);
  if (!room.joinUrl) {
    return (
      <section>
        <h2>No network</h2>
        <p>Connect this computer to Wi-Fi, or turn on its hotspot. A code to scan will appear here.</p>
      </section>
    );
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(room.joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* the address is on screen to copy by hand */ }
  };
  const newCode = () => {
    if (!room.listeners.length || window.confirm('Everyone will be disconnected and must scan the new code. Continue?')) {
      send({ type: 'new-code' });
    }
  };
  const { host, hostname } = new URL(room.joinUrl);
  return (
    <div className="join">
      <h2>Scan to listen</h2>
      <img className="qr" src={room.qr} alt={`QR code for ${room.joinUrl}`} width="200" height="200" />
      <p>Or open <b className="address">{host}</b> and enter</p>
      <p className="room-code">{room.code}</p>
      <button className="text" onClick={copy}>{copied ? 'Link copied' : 'Copy link'}</button>
      <details>
        <summary>Phone can't connect?</summary>
        <p>The phone must be on the same Wi-Fi as this computer, with any VPN off. Guest Wi-Fi often blocks this; a hotspot works instead.</p>
        <p>If this computer's firewall asks about Node.js, allow it.</p>
        {room.addresses.length > 1 && (
          <label className="field">Network
            <select value={hostname} onChange={(e) => send({ type: 'address', address: e.target.value })}>
              {room.addresses.map((a) => <option key={a.address} value={a.address}>{a.name} ({a.address})</option>)}
            </select>
          </label>
        )}
        <button className="text" onClick={newCode}>Make a new code</button>
      </details>
    </div>
  );
}
