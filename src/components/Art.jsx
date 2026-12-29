import React from 'react';
import { AppWindow, Clapperboard, Mic, MonitorSpeaker, Music2, TrafficCone } from 'lucide-react';

const ICONS = { tab: AppWindow, file: Clapperboard, vlc: TrafficCone, computer: MonitorSpeaker, mic: Mic, test: Music2 };

/** Each source keeps one colour and picture everywhere: tile, player bar and phones. */
export function Art({ kind }) {
  const Icon = ICONS[kind] ?? Music2;
  return <span className={`art tint-${kind ?? 'none'}`} aria-hidden="true"><Icon strokeWidth={1.75} /></span>;
}
