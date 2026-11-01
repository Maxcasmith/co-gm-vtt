import type { ReactNode } from 'react';
import type { Terrain } from 'shared';

// Line icons for the hex panel's terrain line, drawn in currentColor — each terrain's tint is in
// world-map.css (.terrain-icon--<terrain>), matching its colour on the map.
const PATHS: Record<Terrain, ReactNode> = {
  mountain: <><path d="M2.5 19.5 9 7l3.5 6.5L15 9.5l6.5 10z" /><path d="M7.2 10.5 9 12l1.6-1.8" /></>,
  hills: <path d="M2 18.5c1.5-4 3.5-6 6-6s4.5 2 6 6M10.5 14.5c1.3-2.7 3-4 5-4s4.5 2.7 6.5 8H2" />,
  forest: <><path d="M12 3 6.5 11h3L6 16h12l-3.5-5h3z" /><path d="M12 16v4.5" /></>,
  bog: <><path d="M3 18c1.5-1 3-1 4.5 0s3 1 4.5 0 3-1 4.5 0 3 1 4.5 0" /><path d="M8 15V7.5M12 15V5M16 15V8.5M10 15l-1.5-4M14 15l1.5-3.5" /></>,
  plains: <><path d="M3 19h18" /><path d="M6 16l-1-3M6 16l1-3.5M12 16l-1.2-4M12 16l1.2-4.5M18 16l-1-3M18 16l1-3.5" /></>,
  beach: <><path d="M3 15c2-1.3 4-1.3 6 0s4 1.3 6 0 4-1.3 6 0" /><path d="M3 19.5h18" /><circle cx="17" cy="6.5" r="2.5" /></>,
  water: <path d="M3 9c1.5-1.3 3-1.3 4.5 0s3 1.3 4.5 0 3-1.3 4.5 0 3 1.3 4.5 0M3 14c1.5-1.3 3-1.3 4.5 0s3 1.3 4.5 0 3-1.3 4.5 0 3 1.3 4.5 0M3 19c1.5-1.3 3-1.3 4.5 0s3 1.3 4.5 0 3-1.3 4.5 0 3 1.3 4.5 0" />,
  snow: <><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" /><path d="M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5M4 10.5l3.3-1L6.5 6M17.5 18l-.8-3.5 3.3-1M4 13.5l3.3 1L6.5 18M17.5 6l-.8 3.5 3.3 1" /></>,
  desert: <><path d="M2 19c3-4.5 6-6 9-6s6 2.5 11 6" /><path d="M8 15.5c2-3 4-4.5 6.5-4.5 2 0 3.5 1 5 2.5" /><circle cx="17" cy="5.5" r="2.2" /></>,
  road: <><path d="M9 3 6 21M15 3l3 18" /><path d="M12 5v2.5M12 10.5v3M12 16.5V19" /></>,
};

export function TerrainIcon({ terrain }: { terrain: Terrain }) {
  return (
    <svg className={`terrain-icon terrain-icon--${terrain}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[terrain]}
    </svg>
  );
}
