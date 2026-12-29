import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, RotateCw } from 'lucide-react';
import { DelayLine } from '../lib/delay-line.js';
import { BrowserSource } from '../lib/host-source.js';
import { toVtt } from '../lib/subtitles.js';
import { Art } from './Art.jsx';
import { PlayerBar, toggleFullscreen } from './PlayerBar.jsx';
import { Slider } from './Slider.jsx';

// Measured: a browser shows a frame about this long after it is due.
const DISPLAY_MS = 30;

const clock = (s) => {
  if (!Number.isFinite(s)) return '0:00';
  const parts = [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60];
  return (parts[0] ? [parts[0], String(parts[1]).padStart(2, '0')] : [parts[1]]).concat(String(parts[2]).padStart(2, '0')).join(':');
};

/**
 * Plays the file twice: a hidden copy supplies the sound that is sent out, and the
 * visible, muted copy trails it by the room delay. The picture therefore matches
 * what people hear, however long the sound takes to reach them.
 */
export function Movie({ media, delayMs, startAt = 0, onPcm, onReady, onError, onUnplayable, onAudioTrack, bar }) {
  const sound = useRef(null);
  const picture = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [nudge, setNudge] = useState(0);
  const [added, setAdded] = useState(null); // subtitles from a separate file
  const [chosen, setChosen] = useState('off');
  const [hasPicture, setHasPicture] = useState(true);
  const lag = useRef(0);
  lag.current = delayMs - DISPLAY_MS + nudge;

  const callbacks = useRef({});
  callbacks.current = { onPcm, onReady, onError, onUnplayable };

  useEffect(() => {
    const leader = document.createElement('video'); // never shown
    leader.preload = 'auto';
    leader.playsInline = true;
    leader.src = media.url;
    sound.current = leader;
    const follower = picture.current;
    follower.src = media.url;

    let cancelled = false;
    const source = new BrowserSource((pcm) => callbacks.current.onPcm(pcm));
    source.open().then(() => {
      if (cancelled) { source.close(); return; }
      source.connectElement(leader);
      callbacks.current.onReady();
    }).catch((err) => { if (!cancelled) callbacks.current.onError(err.message); });

    const line = new DelayLine();
    const follow = () => {
      const now = performance.now();
      line.record(now, leader.currentTime, !leader.paused && !leader.seeking && leader.readyState > 2);
      const target = line.at(now - lag.current);
      if (!target || follower.seeking || follower.readyState < 1) return;
      const drift = follower.currentTime - target.media;
      if (!target.playing) {
        if (!follower.paused) follower.pause();
        if (Math.abs(drift) > 0.04) follower.currentTime = target.media;
        return;
      }
      if (follower.paused && !follower.ended) follower.play().catch(() => {});
      if (Math.abs(drift) > 0.4) {
        follower.currentTime = target.media;
        follower.playbackRate = 1;
      } else {
        // Glide the rest of the way: seeking on every small error would stutter.
        follower.playbackRate = Math.abs(drift) < 0.012 ? 1 : 1 - Math.max(-0.15, Math.min(0.15, drift));
      }
    };
    const timer = setInterval(follow, 40);

    leader.onplay = () => setPlaying(true);
    leader.onpause = () => setPlaying(false);
    leader.ontimeupdate = () => {
      setTime(leader.currentTime);
      // Chrome shows a film whose sound it cannot decode without saying anything is wrong.
      if (leader.currentTime > startAt + 1.5 && leader.webkitAudioDecodedByteCount === 0) callbacks.current.onUnplayable();
    };
    leader.onloadedmetadata = () => {
      setDuration(leader.duration);
      const picture = leader.videoWidth > 0;
      setHasPicture(picture);
      if (!picture && media.isVideo) callbacks.current.onUnplayable();
      if (startAt) leader.currentTime = startAt;
    };
    leader.onerror = () => callbacks.current.onUnplayable();
    return () => {
      cancelled = true;
      clearInterval(timer);
      Object.assign(leader, { onplay: null, onpause: null, ontimeupdate: null, onloadedmetadata: null, onerror: null });
      leader.pause();
      leader.removeAttribute('src');
      leader.load();
      source.close();
    };
  }, [media.url]);

  useEffect(() => () => { if (added) URL.revokeObjectURL(added.url); }, [added]);

  const subtitles = [...media.subtitles, ...(added ? [added] : [])];
  useEffect(() => {
    for (const track of picture.current.textTracks) track.mode = track.id === chosen ? 'showing' : 'disabled';
  }, [chosen, added]);

  const toggle = () => {
    const leader = sound.current;
    if (leader.paused) leader.play().catch(() => {});
    else leader.pause();
  };
  const seek = (to) => {
    sound.current.currentTime = Math.max(0, Math.min(duration, to));
    setTime(sound.current.currentTime);
  };
  const skip = (seconds) => seek(sound.current.currentTime + seconds);

  const keys = useRef(null);
  keys.current = (e) => {
    if (e.target.closest('input, select, button, summary, a') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') toggle();
    else if (e.key === 'ArrowLeft') skip(-10);
    else if (e.key === 'ArrowRight') skip(10);
    else if (e.key === 'f') toggleFullscreen();
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const listen = (e) => keys.current(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  const addSubtitles = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setAdded({ id: `file-${Date.now()}`, name: file.name, url: URL.createObjectURL(new Blob([toVtt(await file.text())], { type: 'text/vtt' })) });
  };
  useEffect(() => { if (added) setChosen(added.id); }, [added]);

  const options = (
    <>
      {hasPicture && (
        <>
          <label className="field">Subtitles
            <select value={chosen} onChange={(e) => setChosen(e.target.value)}>
              <option value="off">Off</option>
              {subtitles.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="button">Add a subtitle file<input type="file" accept=".srt,.vtt" onChange={addSubtitles} /></label>
        </>
      )}
      {media.tracks.length > 1 && (
        <label className="field">Sound track
          <select value={media.audio} onChange={(e) => onAudioTrack(Number(e.target.value), sound.current.currentTime)}>
            {media.tracks.map((t) => <option key={t.index} value={t.index}>{t.name}</option>)}
          </select>
        </label>
      )}
    </>
  );

  return (
    <>
      <section className={hasPicture ? 'movie' : 'movie audio-only'} aria-label={`Player: ${media.title}`}>
        <video ref={picture} muted playsInline onClick={toggle} onDoubleClick={toggleFullscreen}>
          {subtitles.map((s) => <track key={s.id} id={s.id} kind="subtitles" src={s.url} label={s.name} />)}
        </video>
        {!hasPicture && <><Art kind="file" /><h1>{media.title}</h1></>}
      </section>
      <PlayerBar {...bar} picture nudge={nudge} onNudge={setNudge} options={options}>
        <div className="buttons">
          <button className="icon" aria-label="Back 10 seconds" title="Back 10 seconds" onClick={() => skip(-10)}><RotateCcw size={18} /></button>
          <button className="play" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>{playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}</button>
          <button className="icon" aria-label="Forward 10 seconds" title="Forward 10 seconds" onClick={() => skip(10)}><RotateCw size={18} /></button>
        </div>
        <div className="seek">
          <span>{clock(time)}</span>
          <Slider max={duration || 0} step={0.1} value={time} aria-label="Position" onChange={(e) => seek(Number(e.target.value))} />
          <span>{clock(duration)}</span>
        </div>
      </PlayerBar>
    </>
  );
}
