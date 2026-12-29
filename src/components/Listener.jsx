import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { Connection } from '../lib/connection.js';
import { guessDeviceName, listenerId, load, save } from '../lib/device.js';
import { LockScreen } from '../lib/lock-screen.js';
import { Player } from '../lib/player.js';
import { Art } from './Art.jsx';
import { Calibrate } from './Calibrate.jsx';
import { Logo } from './Logo.jsx';
import { Meter } from './Meter.jsx';
import { Slider } from './Slider.jsx';

const DENIED = {
  'bad-code': 'That code is not right. Check it on the host’s screen, or scan the QR code again.',
  'too-many-tries': 'Too many tries. Wait a minute, then try again.',
  'code-changed': 'The host made a new code. Scan the new QR code to come back.',
  removed: 'The host removed this device from the room.',
  full: 'This room is full.',
  elsewhere: 'You are listening in another tab on this device.',
};

export function Listener({ initialCode }) {
  const [code, setCode] = useState(initialCode.toUpperCase());
  const [joined, setJoined] = useState(Boolean(initialCode));
  const [denied, setDenied] = useState(null);

  if (joined && !denied) {
    return <Room code={code} onDenied={(reason) => { setDenied(reason); setJoined(false); }} />;
  }
  const submit = (e) => {
    e.preventDefault();
    setDenied(null);
    setJoined(true);
  };
  return (
    <main className="notice-page">
      <Logo />
      <h1>Enter the room code</h1>
      {denied && <p className="warning" role="alert">{DENIED[denied] ?? 'You could not join this room.'}</p>}
      <form onSubmit={submit}>
        <input
          className="code" value={code} maxLength={6} required autoComplete="off" autoCapitalize="characters" spellCheck="false"
          aria-label="Room code" onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
        />
        <button className="primary">Join</button>
      </form>
    </main>
  );
}

function Room({ code, onDenied }) {
  const [room, setRoom] = useState(null);
  const [status, setStatus] = useState('connecting');
  const [audio, setAudio] = useState('off'); // off | running | suspended | interrupted
  const [name, setName] = useState(() => load('name', null) ?? guessDeviceName());
  const [volume, setVolume] = useState(() => load('volume', 1));
  const [bass, setBass] = useState(() => load('bass', 0));
  const [advance, setAdvance] = useState(() => load('advance', 0));
  const [calibrating, setCalibrating] = useState(false);
  const [stats, setStats] = useState({ behind: 0, gaps: 0, rtt: null });
  const connection = useRef(null);
  const player = useRef(null);
  const lockScreen = useRef(null);
  const nameRef = useRef(name);
  nameRef.current = name;

  useEffect(() => {
    const link = new Connection({
      hello: () => ({ role: 'listener', code, id: listenerId(), name: nameRef.current }),
      onStatus: (next) => {
        setStatus(next);
        if (next === 'reconnecting') player.current.resetTimeline();
      },
      onAudio: (data, received) => player.current.receive(data, received),
      onMessage: (msg) => {
        if (msg.type === 'state') { player.current.setDelay(msg.delayMs); setRoom(msg); }
        else if (msg.type === 'denied') onDenied(msg.reason);
      },
    });
    const sound = new Player(link.clock);
    sound.setVolume(volume);
    sound.setBass(bass);
    sound.setAdvance(advance);
    connection.current = link;
    player.current = sound;

    const lock = LockScreen.needed ? new LockScreen({
      onPlay: () => sound.start(setAudio),
      onPause: () => sound.pause(),
    }) : null;
    lockScreen.current = lock;

    const timer = setInterval(() => {
      const next = { behind: Math.round(sound.stats.behind), gaps: sound.stats.gaps, rtt: link.clock.rtt };
      setStats(next);
      link.send({ type: 'stats', playing: sound.running, ...next, rtt: next.rtt ?? 0 });
    }, 2000);
    const wake = () => {
      if (document.visibilityState !== 'visible') return;
      sound.resume();
      if (performance.now() - link.lastHeard > 4000) link.reconnect();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      link.close();
      lock?.stop();
      sound.stop();
    };
  }, [code]);

  useEffect(() => { lockScreen.current?.describe(room?.live ? room.label : 'Waiting for the host'); }, [room?.live, room?.label]);

  const pause = () => {
    lockScreen.current?.pause();
    player.current.pause();
  };
  const start = async () => {
    lockScreen.current?.start();
    await player.current.start(setAudio);
    setAudio(player.current.ctx.state);
    connection.current.send({ type: 'stats', playing: true, behind: 0, gaps: 0, rtt: connection.current.clock.rtt ?? 0 });
  };
  const change = (key, setter, apply) => (e) => {
    const value = Number(e.target.value);
    setter(value);
    save(key, value);
    apply(value);
  };
  const finishCalibration = (ms) => {
    setCalibrating(false);
    if (ms === null) return;
    setAdvance(ms);
    save('advance', ms);
    player.current.setAdvance(ms);
  };
  const saveName = () => {
    const clean = name.trim() || guessDeviceName();
    setName(clean);
    save('name', clean);
    connection.current.send({ type: 'name', name: clean });
  };

  const started = audio !== 'off';
  const running = audio === 'running';
  const live = Boolean(room?.live);
  let title = 'Connecting…';
  let subtitle = '';
  if (status === 'reconnecting') title = 'Reconnecting…';
  else if (live) {
    title = room.label;
    subtitle = running ? 'You are listening' : 'Put your earbuds in, then press play';
  } else if (room) {
    title = running ? 'Waiting for the host' : 'Ready to listen';
    subtitle = running ? 'Sound starts by itself' : 'Put your earbuds in, then press play';
  }

  if (running && calibrating) {
    return (
      <main className="phone">
        <Logo />
        <Calibrate player={player.current} value={advance} onDone={finishCalibration} />
      </main>
    );
  }
  return (
    <main className={`phone tint-${room?.art ?? 'none'}`}>
      <Logo />
      <Art kind={room?.art} />
      <div className="now">
        <h1 role="status">{title}</h1>
        <p>{subtitle}</p>
      </div>
      <Meter player={player.current} />
      <button className="play" disabled={!room} aria-label={running ? 'Pause' : 'Start listening'} onClick={running ? pause : start}>
        {running ? <Pause size={30} fill="currentColor" /> : <Play size={30} fill="currentColor" />}
      </button>
      {running && live && stats.behind > 40 && (
        <p className="warning">You are {stats.behind} ms behind. Move closer to the Wi-Fi, or ask the host for a longer delay.</p>
      )}
      {started && (
        <>
          <label className="field"><span className="split">Volume <b>{Math.round(volume * 100)}%</b></span>
            <Slider max={2} step={0.05} value={volume} onChange={change('volume', setVolume, (v) => player.current.setVolume(v))} />
          </label>
          <button disabled={!running} onClick={() => setCalibrating(true)}>Sound late? Match my earbuds</button>
          <details>
            <summary>More</summary>
            <label className="field"><span className="split">Bass <b>{bass ? `+${bass} dB` : 'Normal'}</b></span>
              <Slider max={12} step={1} value={bass} onChange={change('bass', setBass, (v) => player.current.setBass(v))} />
            </label>
            <label className="field">Your name, as the host sees it
              <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={saveName} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
            </label>
            <p>
              {LockScreen.needed
                ? 'If sound stops when the phone locks, open the phone’s Settings, find your browser under Apps, and set its battery use to Unrestricted.'
                : 'If sound stops when the phone locks, keep the screen on. On iPhone, turn silent mode off.'}
            </p>
            <small>Round trip {stats.rtt === null ? 'unknown' : `${Math.round(stats.rtt)} ms`}, skips {stats.gaps}, delay {room?.delayMs ?? 0} ms</small>
          </details>
        </>
      )}
    </main>
  );
}
