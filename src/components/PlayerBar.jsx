import React, { useState } from 'react';
import { Maximize2, Minimize2, SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import { Art } from './Art.jsx';
import { Slider } from './Slider.jsx';

export function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
}

/** The bar along the bottom, the same for every source. `children` are the playback controls. */
export function PlayerBar({ art, title, subtitle, children, onStop, speaker, picture, nudge, onNudge, options }) {
  const [open, setOpen] = useState(false);
  const theatre = Boolean(document.fullscreenElement);
  return (
    <footer className="player-bar">
      <div className="playing">
        <Art kind={art} />
        <div><strong title={title}>{title}</strong><small>{subtitle}</small></div>
      </div>
      <div className="transport">{children}</div>
      <div className="tools">
        {picture && (
          <div className="popover-holder">
            <button className="icon" aria-label="Playback options" title="Playback options" aria-expanded={open} onClick={() => setOpen(!open)}><SlidersHorizontal size={18} /></button>
            {open && (
              <div className="popover">
                {options}
                <label className="field"><span className="split">Picture timing <b>{nudge ? `${nudge > 0 ? '+' : '−'}${Math.abs(nudge)} ms` : 'Matched'}</b></span>
                  <Slider min={-300} max={300} step={10} value={nudge} onChange={(e) => onNudge(Number(e.target.value))} />
                </label>
                <small>If lips move before the voice, slide right.</small>
              </div>
            )}
          </div>
        )}
        {speaker && (
          <button className="icon speaker" aria-pressed={speaker.on} onClick={speaker.toggle}
            aria-label="Play on this computer too" title={speaker.on ? 'Mute this computer' : 'Play on this computer too'}>
            {speaker.on ? <Volume2 size={18} /> : <VolumeX size={18} />}
          </button>
        )}
        {picture && <button className="icon" aria-label="Full screen" title="Full screen" onClick={toggleFullscreen}>{theatre ? <Minimize2 size={18} /> : <Maximize2 size={18} />}</button>}
        <button className="stop" onClick={onStop}>Stop</button>
      </div>
    </footer>
  );
}
