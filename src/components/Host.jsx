import React, { useEffect, useRef, useState } from 'react';
import { Connection } from '../lib/connection.js';
import { chooseAudio, closeMedia, importMedia, playsNatively, waitForMedia } from '../lib/open-media.js';
import { BrowserSource, SourceError, listInputs, openInput, pickShared } from '../lib/host-source.js';
import { Player } from '../lib/player.js';
import { Art } from './Art.jsx';
import { JoinCard } from './JoinCard.jsx';
import { ListenerList } from './ListenerList.jsx';
import { Logo } from './Logo.jsx';
import { Movie } from './Movie.jsx';
import { PlayerBar } from './PlayerBar.jsx';
import { TabView } from './TabView.jsx';

const DELAYS = [
  { ms: 150, name: 'Fast', hint: 'Shortest wait. Needs strong Wi-Fi.' },
  { ms: 300, name: 'Balanced', hint: 'Right for most homes.' },
  { ms: 600, name: 'Smooth', hint: 'For busy Wi-Fi or slow earbuds.' },
];
const desktop = window.synkroDesktop; // only in the installed app
const tabOnly = new URLSearchParams(location.search).get('share') === 'tab'; // opened by the app to share a tab
const MOVIE_DELAY = 600; // costs nothing here, because the picture waits for the sound

export function Host() {
  const [room, setRoom] = useState(null);
  const [status, setStatus] = useState('connecting');
  const [error, setError] = useState(null);
  const [silent, setSilent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [media, setMedia] = useState(null); // the open film or song
  const [importing, setImporting] = useState(null); // { name, phase, progress }
  const [theatre, setTheatre] = useState(false);
  const [tab, setTab] = useState(null);
  const [inputs, setInputs] = useState(null);
  const [needsVlc, setNeedsVlc] = useState(false);
  const [monitoring, setMonitoring] = useState(false);
  const [blocked, setBlocked] = useState(null);
  const connection = useRef(null);
  const source = useRef(null);
  const confirmed = useRef(false); // the server has reported the current source as live
  const player = useRef(null);
  const delayBeforeMovie = useRef(null);
  const openTask = useRef(null);
  const openFile = useRef(null); // the original File, in case it needs converting after all
  const gapHistory = useRef(new Map());
  const send = (message) => connection.current.send(message);

  useEffect(() => {
    const link = new Connection({
      hello: () => ({ role: 'host' }),
      onStatus: (next) => {
        setStatus(next);
        // The server ends a shared source when the page drops off, so tidy up to match.
        if (next === 'reconnecting') { closeSource(); closeFile(); setMonitoring(false); player.current.stop(); }
      },
      onAudio: (data, received) => player.current.receive(data, received),
      onMessage: (msg) => {
        if (msg.type === 'host-state') {
          player.current.setDelay(msg.delayMs);
          setRoom({ ...msg, listeners: msg.listeners.map((l) => ({ ...l, recentGaps: recentGaps(l) })) });
          if (msg.source) confirmed.current = true;
          // A report sent before our start request arrived must not end the new source.
          else if (confirmed.current) { closeSource(); restoreDelay(); }
        } else if (msg.type === 'error') setError(msg.message);
        else if (msg.type === 'replaced' || msg.type === 'denied') { closeSource(); closeFile(); setBlocked(msg.type); }
      },
    });
    connection.current = link;
    player.current = new Player(link.clock);
    return () => { link.close(); closeSource(); closeFile(); player.current.stop(); };
  }, []);

  const live = Boolean(room?.live);
  useEffect(() => {
    if (!live) return undefined;
    const warn = (e) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [live]);

  // In full screen the controls step aside until the mouse moves.
  useEffect(() => {
    let timer;
    const wake = () => {
      document.body.classList.remove('idle');
      clearTimeout(timer);
      if (document.fullscreenElement) timer = setTimeout(() => document.body.classList.add('idle'), 2500);
    };
    const change = () => { setTheatre(Boolean(document.fullscreenElement)); wake(); };
    document.addEventListener('fullscreenchange', change);
    document.addEventListener('mousemove', wake);
    document.addEventListener('keydown', wake);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('fullscreenchange', change);
      document.removeEventListener('mousemove', wake);
      document.removeEventListener('keydown', wake);
    };
  }, []);

  /** True if this listener's sound skipped within the last 15 seconds. */
  function recentGaps({ id, gaps = 0 }) {
    const seen = gapHistory.current.get(id);
    if (!seen) gapHistory.current.set(id, { gaps, at: -Infinity });
    else if (gaps !== seen.gaps) {
      if (gaps > seen.gaps) seen.at = Date.now();
      seen.gaps = gaps;
    }
    return Date.now() - (seen?.at ?? -Infinity) < 15_000;
  }

  /** Cancels any conversion under way and lets go of the open file. */
  function closeFile() {
    openTask.current?.abort();
    openTask.current = null;
    openFile.current = null;
    setImporting(null);
    setMedia((old) => { release(old); return null; });
  }

  function release(old) {
    if (old?.id) closeMedia(old.id);
    else if (old) URL.revokeObjectURL(old.url);
  }

  function closeSource() {
    confirmed.current = false;
    source.current?.close();
    source.current = null;
    setTab(null);
  }

  /** Waiting longer costs nothing while Synkro shows the picture, and suits any earbuds. */
  function applyMovieDelay(current) {
    if (delayBeforeMovie.current === null) delayBeforeMovie.current = current;
    send({ type: 'delay', ms: MOVIE_DELAY });
  }

  function restoreDelay() {
    if (delayBeforeMovie.current !== null) send({ type: 'delay', ms: delayBeforeMovie.current });
    delayBeforeMovie.current = null;
  }

  const attempt = async (task) => {
    setError(null);
    setBusy(true);
    try {
      await task();
    } catch (err) {
      if (!(err instanceof SourceError)) console.error(err);
      setError(err instanceof SourceError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const shareStream = async (stream, label, art) => {
    if (!stream) return;
    const next = new BrowserSource((pcm) => connection.current.sendAudio(pcm));
    try {
      await next.open();
      next.connectStream(stream, stop);
    } catch (err) {
      stream.getTracks().forEach((track) => track.stop());
      await next.close();
      throw err;
    }
    closeSource();
    source.current = next;
    setInputs(null);
    send({ type: 'start', kind: 'browser', label, art });
  };

  const shareComputer = () => {
    if (room.system) { setError(null); send({ type: 'start', kind: 'system', silent }); return; }
    attempt(async () => shareStream(await pickShared('computer', { mute: silent }), 'Computer sound', 'computer'));
  };
  const shareTab = () => attempt(async () => {
    if (desktop) {
      if (!await desktop.shareTab()) throw new SourceError('Sharing a browser tab needs Chrome or Edge on this computer.');
      return;
    }
    const stream = await pickShared('tab');
    if (!stream) return;
    await shareStream(stream, 'Browser tab', 'tab');
    applyMovieDelay(room.delayMs);
    setTab(stream);
  });
  const showInputs = () => attempt(async () => setInputs(await listInputs()));
  const shareInput = (input) => attempt(async () => shareStream(await openInput(input.id), input.label, 'mic'));

  const shareVlc = () => {
    setError(null);
    setNeedsVlc(!room.vlc);
    if (!room.vlc) return;
    if (room.system) {
      applyMovieDelay(room.delayMs);
      send({ type: 'start', kind: 'vlc' });
      return;
    }
    attempt(async () => {
      const stream = await pickShared('computer', { mute: true });
      if (!stream) return;
      applyMovieDelay(room.delayMs);
      await shareStream(stream, 'VLC', 'vlc');
      send({ type: 'open-vlc' });
    });
  };

  const describe = (file, result) => ({
    id: result.id,
    url: `/api/media/${result.id}/video.mp4?audio=${result.audio}`,
    title: file.name.replace(/\.[^.]+$/, ''),
    tracks: result.tracks,
    audio: result.audio,
    subtitles: result.subtitles.map((sub) => ({ id: `sub-${sub.index}`, name: sub.name, url: `/api/media/${result.id}/${sub.index}.vtt` })),
  });

  /** Runs a conversion with progress on screen; `begin` resolves to the finished media or null. */
  const convert = async (file, begin, startAt = 0) => {
    openTask.current?.abort();
    const task = new AbortController();
    openTask.current = task;
    setImporting({ name: file.name, phase: 'reading', progress: 0 });
    try {
      const result = await begin({ signal: task.signal, onProgress: (step) => { if (!task.signal.aborted) setImporting({ name: file.name, ...step }); } });
      if (result && !task.signal.aborted) setMedia({ ...describe(file, result), startAt });
    } catch (err) {
      if (!task.signal.aborted) { stop(); setError(err.message); }
    } finally {
      if (openTask.current === task) { openTask.current = null; setImporting(null); }
    }
  };

  const open = (file) => {
    if (!file) return;
    setError(null);
    closeFile();
    openFile.current = file;
    applyMovieDelay(room.delayMs);
    if (playsNatively(file)) {
      setMedia({
        url: URL.createObjectURL(file), title: file.name.replace(/\.[^.]+$/, ''), tracks: [], subtitles: [],
        isVideo: /\.(mp4|m4v|webm)$/i.test(file.name),
      });
    } else convert(file, (options) => importMedia(file, options));
  };

  const unplayable = () => {
    const file = openFile.current;
    if (!file || media?.id) { stop(); setError('This file could not be played. Try it in VLC.'); return; }
    release(media);
    setMedia(null);
    convert(file, (options) => importMedia(file, options));
  };

  const changeAudio = (index, startAt) => {
    const { id } = media;
    setMedia(null);
    convert(openFile.current, async (options) => {
      await chooseAudio(id, index);
      return waitForMedia(id, options);
    }, startAt);
  };

  const stop = () => {
    send({ type: 'stop' });
    closeSource();
    closeFile();
    restoreDelay();
    if (document.fullscreenElement) document.exitFullscreen();
    setMonitoring(false);
    send({ type: 'monitor', on: false });
    player.current.stop();
  };
  const toggleMonitor = async () => {
    const on = !monitoring;
    setMonitoring(on);
    send({ type: 'monitor', on });
    if (on) await player.current.start();
    else player.current.stop();
  };

  if (blocked === 'replaced' && desktop) {
    return (
      <main className="notice-page">
        <Logo />
        <h1>Synkro is open in your browser</h1>
        <p>Share the tab from the window that just opened. Close that window to come back here.</p>
        <button onClick={() => location.reload()}>Come back now</button>
      </main>
    );
  }
  if (blocked) {
    return (
      <main className="notice-page">
        <Logo />
        <h1>{blocked === 'replaced' ? 'Synkro is open in another tab' : 'Open Synkro on the host computer'}</h1>
        <p>{blocked === 'replaced' ? 'Only one tab can be in charge at a time.' : 'Only the computer that runs Synkro can control the room.'}</p>
        {blocked === 'replaced' && <button className="primary" onClick={() => location.reload()}>Use this tab</button>}
      </main>
    );
  }
  if (!room) return <main className="notice-page"><Logo /><p role="status">Connecting…</p></main>;

  const inVlc = Boolean(room.source) && room.art === 'vlc';
  const matched = media || tab || importing || inVlc; // the picture is already matched to the sound
  const struggling = live && room.listeners.some((l) => l.playing && (l.recentGaps || l.behind > 40));
  const seconds = (room.delayMs / 1000).toFixed(2).replace(/0$/, '');
  const count = room.listeners.length;
  const audience = count === 0 ? 'Nobody has joined yet' : `${count} ${count === 1 ? 'person' : 'people'} listening`;
  const speaker = { on: monitoring, toggle: toggleMonitor };
  const bar = { subtitle: audience, onStop: stop };
  const drop = (e) => { e.preventDefault(); if (!live && !importing) open(e.dataTransfer.files[0]); };

  return (
    <div className={`app ${theatre ? 'theatre' : ''} ${live || media ? 'with-bar' : ''}`}>
      <aside>
        <section className="panel">
          <Logo />
          <JoinCard room={room} send={send} />
        </section>
        <section className="panel people-panel">
          <ListenerList listeners={room.listeners} live={live} onRemove={(id) => send({ type: 'remove', id })} />
        </section>
      </aside>

      <main className={`panel stage tint-${room.art ?? 'none'}`} onDragOver={(e) => e.preventDefault()} onDrop={drop}>
        {status !== 'connected' && <p className="banner" role="status">Reconnecting…</p>}
        {error && <div className="banner" role="alert"><p>{error}</p><button className="text" onClick={() => setError(null)}>Dismiss</button></div>}

        {media && (
          <Movie
            key={media.url}
            media={media}
            startAt={media.startAt}
            delayMs={room.delayMs}
            onPcm={(pcm) => connection.current.sendAudio(pcm)}
            onReady={() => send({ type: 'start', kind: 'browser', label: media.title, art: 'file' })}
            onError={(message) => { stop(); setError(message); }}
            onUnplayable={unplayable}
            onAudioTrack={changeAudio}
            bar={{ ...bar, art: 'file', title: media.title, speaker }}
          />
        )}
        {tab && <TabView stream={tab} delayMs={room.delayMs} bar={{ ...bar, art: 'tab', title: 'Browser tab', speaker }} />}

        {importing && (
          <div className="sharing">
            <Art kind="file" />
            <h1>{importing.name}</h1>
            <progress value={importing.progress} max="1" aria-label="Preparing" />
            <p role="status">{importing.phase === 'reading' ? 'Opening the file' : 'Converting it for the browser'}: {Math.round(importing.progress * 100)}%</p>
            {room.vlc && importing.phase === 'converting' && <p>In a hurry? VLC plays it right away. <button className="text" onClick={() => { stop(); shareVlc(); }}>Use VLC instead</button></p>}
            <button onClick={stop}>Cancel</button>
          </div>
        )}

        {!live && !matched && tabOnly && (
          <div className="sharing">
            <Art kind="tab" />
            <h1>Share a browser tab</h1>
            <p>Open the video in a normal tab first, then choose that tab here. Close this window to go back to the Synkro app.</p>
            <button className="primary" disabled={busy} onClick={shareTab}>Choose a tab</button>
          </div>
        )}

        {!live && !matched && !tabOnly && needsVlc && (
          <div className="sharing">
            <Art kind="vlc" />
            <h1>{room.vlc ? 'VLC is ready' : 'VLC is not installed yet'}</h1>
            <p>{room.vlc ? 'Synkro found it on this computer.' : 'It is a free player from videolan.org. Install it, then come back here. The Microsoft Store version does not work with Synkro.'}</p>
            <div className="chips">
              {room.vlc
                ? <button className="primary" disabled={busy} onClick={shareVlc}>Open VLC</button>
                : (
                  <>
                    <a className="button" href="https://www.videolan.org/vlc/" target="_blank" rel="noreferrer">Get VLC</a>
                    <button onClick={() => { setError(null); send({ type: 'find-vlc' }); }}>I have installed it</button>
                  </>
                )}
              <button onClick={() => { setError(null); setNeedsVlc(false); }}>Back</button>
            </div>
          </div>
        )}

        {!live && !matched && !tabOnly && !needsVlc && (
          <>
            <h1>What do you want to share?</h1>
            <div className="tiles">
              <button className="source tint-tab" disabled={busy} onClick={shareTab}>
                <strong>Browser tab</strong><span>YouTube, any website</span><Art kind="tab" />
              </button>
              <label className="source tint-file">
                <strong>Video or music file</strong><span>Any format</span><Art kind="file" />
                <input type="file" accept="video/*,audio/*,.mkv,.avi,.wmv,.flv,.ts,.m2ts,.mts,.vob,.rmvb,.divx,.mka,.ape,.dts,.ac3" onChange={(e) => { const [file] = e.target.files; e.target.value = ''; open(file); }} />
              </label>
              <button className="source tint-vlc" disabled={busy} onClick={shareVlc}>
                <strong>VLC player</strong><span>With all its subtitle tools</span><Art kind="vlc" />
              </button>
              <button className="source tint-computer" disabled={busy} onClick={shareComputer}>
                <strong>Everything</strong><span>{room.system || desktop ? 'All sound on this computer' : 'Pick “Entire screen” with system audio'}</span><Art kind="computer" />
              </button>
            </div>
            <div className="chips">
              <button disabled={busy} onClick={showInputs}>Microphone</button>
              <button onClick={() => send({ type: 'start', kind: 'test' })}>Test sound</button>
            </div>
            {inputs && (
              <div className="chips">
                {inputs.length === 0 && <p>No microphone was found.</p>}
                {inputs.map((input) => <button key={input.id} disabled={busy} onClick={() => shareInput(input)}>{input.label}</button>)}
              </div>
            )}
          </>
        )}

        {live && !media && !tab && !importing && (
          <>
            <div className="sharing">
              <Art kind={room.art} />
              <h1>{room.label}</h1>
              <p>{{
                vlc: 'Open any video in the VLC window. Its picture is already matched to the earbuds, and closing VLC ends sharing.',
                test: 'Everyone should hear a short tune, together.',
              }[inVlc ? 'vlc' : room.source.kind] ?? 'Play something and everyone hears it. Keep this page open.'}</p>
              {struggling && room.delayMs < 600 && (
                <p className="warning">Someone can't keep up. <button className="text" onClick={() => send({ type: 'delay', ms: 600 })}>Use a longer delay</button></p>
              )}
            </div>
            <PlayerBar {...bar} art={room.art} title={room.label} speaker={room.source.kind === 'vlc' ? speaker : null} />
          </>
        )}

        {!matched && (
          <details className="settings">
            <summary>Settings</summary>
            <div className="field">
              <span id="delay">Delay</span>
              <div className="chips" role="group" aria-labelledby="delay">
                {DELAYS.map((d) => (
                  <button key={d.ms} aria-pressed={room.delayMs === d.ms} onClick={() => send({ type: 'delay', ms: d.ms })}>{d.name}</button>
                ))}
              </div>
              <small>{DELAYS.find((d) => d.ms === room.delayMs)?.hint} Files, tabs and VLC match the picture by themselves; for other players, make the sound {seconds} s earlier.</small>
            </div>
            {(room.system || desktop) && !live && (
              <label className="check">
                <input type="checkbox" checked={silent} onChange={(e) => setSilent(e.target.checked)} />
                Mute this computer's speakers when sharing everything
              </label>
            )}
          </details>
        )}
      </main>
    </div>
  );
}
