import React from 'react';

// Two identical halves, one turned half a circle, that lock into an S.
const HALF = 'M47 11.5H25.5A10.5 10.5 0 0 0 18 29.4L26.5 37.5';

export const Logo = () => (
  <span className="logo">
    <svg viewBox="9 5 46 54" aria-hidden="true">
      <path d={HALF} />
      <path d={HALF} transform="rotate(180 32 32)" />
    </svg>
    Synkro
  </span>
);
