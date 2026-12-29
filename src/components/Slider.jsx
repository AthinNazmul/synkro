import React from 'react';

export function Slider({ value, min = 0, max, ...rest }) {
  const filled = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return <input type="range" min={min} max={max} value={value} style={{ '--filled': `${filled}%` }} {...rest} />;
}
