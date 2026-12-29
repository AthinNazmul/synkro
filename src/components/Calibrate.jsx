import React, { useEffect, useRef, useState } from 'react';
import { Slider } from './Slider.jsx';

const BEAT_S = 1;

/** Tick and flash happen together once the slider matches how late the earbuds are. */
export function Calibrate({ player, value, onDone }) {
  const [ms, setMs] = useState(value);
  const dot = useRef(null);
  const latest = useRef(ms);
  latest.current = ms;

  useEffect(() => {
    const { ctx } = player;
    const output = ctx.createGain();
    output.gain.value = 0.6;
    output.connect(ctx.destination);
    const streamGain = player.input.gain;
    streamGain.setTargetAtTime(0, ctx.currentTime, 0.02);

    const first = performance.now() / 1000 + 1;
    let beat = 0;
    const timer = setInterval(() => {
      const { mapping } = player.measureMapping();
      // The slider goes up to 600 ms, so each tick is booked more than that far ahead.
      while (first + beat * BEAT_S < performance.now() / 1000 + 0.8) {
        const at = first + beat * BEAT_S + mapping - latest.current / 1000;
        beat += 1;
        if (at < ctx.currentTime) continue;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = 1500;
        gain.gain.setValueAtTime(1, at);
        gain.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
        osc.connect(gain).connect(output);
        osc.start(at);
        osc.stop(at + 0.06);
      }
    }, 50);

    let frame;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const phase = (((performance.now() / 1000 - first) % BEAT_S) + BEAT_S) % BEAT_S;
      const glow = Math.max(0, 1 - phase / 0.18);
      if (dot.current) {
        dot.current.style.opacity = 0.15 + 0.85 * glow;
        dot.current.style.transform = `scale(${0.7 + 0.3 * glow})`;
      }
    };
    draw();
    return () => {
      clearInterval(timer);
      cancelAnimationFrame(frame);
      output.disconnect();
      streamGain.setTargetAtTime(1, ctx.currentTime, 0.02);
    };
  }, [player]);

  return (
    <section className="calibrate" aria-label="Match my earbuds">
      <h1>Match my earbuds</h1>
      <p>Move the slider until you hear each tick exactly when the dot flashes.</p>
      <div className="flash"><i ref={dot} /></div>
      <label className="field"><span className="split">Earbud delay <b>{ms} ms</b></span>
        <Slider max={600} step={10} value={ms} onChange={(e) => setMs(Number(e.target.value))} />
      </label>
      <p className="split"><small>← Tick too early</small><small>Tick too late →</small></p>
      <button className="primary" onClick={() => onDone(ms)}>Save</button>
      <button className="text" onClick={() => onDone(null)}>Cancel</button>
    </section>
  );
}
