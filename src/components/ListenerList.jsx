import React from 'react';
import { X } from 'lucide-react';

function problem(listener, live) {
  if (!listener.playing) return 'Not started yet';
  if (live && listener.recentGaps) return 'Weak Wi-Fi';
  if (live && listener.behind > 40) return `${listener.behind} ms late`;
  return null;
}

export function ListenerList({ listeners, live, onRemove }) {
  return (
    <>
      <h2>Listening</h2>
      {!listeners.length && <p>People appear here when they join.</p>}
      <ul className="people">
        {listeners.map((listener) => {
          const trouble = problem(listener, live);
          return (
            <li key={listener.id}>
              <i className="avatar" aria-hidden="true">{[...listener.name][0].toUpperCase()}</i>
              <div><strong>{listener.name}</strong><small className={trouble && listener.playing ? 'warning' : ''}>{trouble ?? (live ? 'In sync' : 'Ready')}</small></div>
              <button className="icon" aria-label={`Remove ${listener.name}`} title="Remove" onClick={() => onRemove(listener.id)}><X size={16} /></button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
