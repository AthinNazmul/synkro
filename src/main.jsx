import React from 'react';
import { createRoot } from 'react-dom/client';
import { Host } from './components/Host.jsx';
import { Listener } from './components/Listener.jsx';
import '@fontsource-variable/figtree';
import './styles.css';

// This computer hosts; every other device listens. The server enforces it too.
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const code = /^\/j\/([^/]+)/.exec(location.pathname)?.[1] ?? new URLSearchParams(location.search).get('room');
const hosting = local && !code && location.pathname === '/';

createRoot(document.getElementById('root')).render(hosting ? <Host /> : <Listener initialCode={code ?? ''} />);
