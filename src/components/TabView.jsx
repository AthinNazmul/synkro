import React, { useEffect, useRef, useState } from 'react';
import { FrameQueue } from '../lib/frame-queue.js';
import { PlayerBar } from './PlayerBar.jsx';

// Measured: Chrome delivers a tab's sound about this much later than its picture.
const SOUND_LAG_MS = 35;

/** Shows a shared tab's picture late by the room delay, so it matches what people hear. */
export function TabView({ stream, delayMs, bar }) {
  const canvas = useRef(null);
  const [nudge, setNudge] = useState(0);
  const lag = useRef(0);
  lag.current = delayMs + SOUND_LAG_MS + nudge;

  useEffect(() => {
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = new MediaStream(stream.getVideoTracks());
    video.play().catch(() => {});
    const queue = new FrameQueue();
    const output = canvas.current.getContext('bitmaprenderer');
    let drawing;
    let reading;
    const read = (now) => {
      reading = video.requestVideoFrameCallback(read);
      // A copy is needed: holding on to the originals would stall the capture.
      queue.add(now, createImageBitmap(video));
    };
    reading = video.requestVideoFrameCallback(read);
    const draw = () => {
      drawing = requestAnimationFrame(draw);
      const frame = queue.take(performance.now() - lag.current);
      if (!frame) return;
      if (canvas.current.width !== frame.width || canvas.current.height !== frame.height) {
        canvas.current.width = frame.width;
        canvas.current.height = frame.height;
      }
      output.transferFromImageBitmap(frame);
    };
    draw();
    return () => {
      cancelAnimationFrame(drawing);
      video.cancelVideoFrameCallback(reading);
      video.srcObject = null;
      queue.clear();
    };
  }, [stream]);

  return (
    <>
      <section className="movie" aria-label="Shared tab"><canvas ref={canvas} /></section>
      <PlayerBar {...bar} picture nudge={nudge} onNudge={setNudge} />
      <p className="tip">Watch here, not in the other tab: this picture matches the earbuds. Pause and skip in the video's own tab. Press F there first to fill this view.</p>
    </>
  );
}
