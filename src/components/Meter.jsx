import React, { useEffect, useRef } from 'react';

/** The level of the sound actually being played, so silence looks like silence. */
export function Meter({ player }) {
  const ref = useRef(null);
  useEffect(() => {
    let frame;
    let shown = 0;
    const samples = new Uint8Array(256);
    const draw = () => {
      frame = requestAnimationFrame(draw);
      let peak = 0;
      if (player?.ctx) {
        player.analyser.getByteTimeDomainData(samples);
        for (const s of samples) peak = Math.max(peak, Math.abs(s - 128) / 128);
      }
      shown = Math.max(Math.sqrt(peak), shown * 0.93);
      if (ref.current) ref.current.style.transform = `scaleX(${shown})`;
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [player]);
  return <div className="meter" aria-hidden="true"><i ref={ref} /></div>;
}
