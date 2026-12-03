import type { ReactNode } from 'react';

// Line icons for the Menu's pinnable items (HudShortcuts), keyed by the item's label — the same key the pinned picks are
// stored under. Drawn in currentColor like TerrainIcon / ConditionIcon. Placeholder art until there is real art.
const PATHS: Record<string, ReactNode> = {
  'Character Sheet': <><circle cx="12" cy="8" r="3.5" /><path d="M5 20c.8-3.8 3.6-6 7-6s6.2 2.2 7 6" /></>,
  'Adventure Log': <><path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5c-3.5-.5-6.5 0-8.5 1.5z" /><path d="M12 6.5v13" /></>,
  'Rest': <path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" />,
  'Party': <><circle cx="9" cy="8.5" r="3" /><path d="M3 19.5c.6-3.3 3-5.3 6-5.3s5.4 2 6 5.3" /><path d="M15.5 5.8a3 3 0 0 1 0 5.4M17.5 14.6c1.8.8 3 2.6 3.5 4.9" /></>,
  'World Map': <><path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20z" /><path d="M9 4v13.5M15 6.5V20" /></>,
  'Trade': <><path d="M4 8.5h14M14.5 5 18 8.5 14.5 12" /><path d="M20 15.5H6M9.5 12 6 15.5 9.5 19" /></>,
  'Crafting': <><path d="M13.5 6.5 17.5 10.5" /><path d="M11 9 4 16a1.8 1.8 0 0 0 2.5 2.5l7-7" /><path d="M12.5 4.5 16 2.5l5.5 5.5-2 3.5-3-.5-3.5-3.5z" /></>,
  'Notes': <><path d="M14 3.5H6.5A1.5 1.5 0 0 0 5 5v14a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V8.5z" /><path d="M14 3.5v5h5M8.5 13h7M8.5 16.5h5" /></>,
  'Calendar': <><rect x="3.5" y="5" width="17" height="15.5" rx="1.5" /><path d="M3.5 10h17M8 3v4M16 3v4M8 14h1M11.5 14h1M15 14h1M8 17.5h1M11.5 17.5h1" /></>,
  'Jukebox': <><path d="M9 17.5V5.5l11-2v12" /><circle cx="6.5" cy="17.5" r="2.5" /><circle cx="17.5" cy="15.5" r="2.5" /></>,
  'Quest Log': <><path d="M5 21V3.5" /><path d="M5 4h12l-2.5 4L17 12H5" /></>,
  'Combat Log': <><path d="M4 4l9.5 9.5M4 4h3.5l9 9M4 4v3.5l9 9" /><path d="M20 4l-9.5 9.5M20 4h-3.5M20 4v3.5" /><path d="M12 16.5 16.5 12M14 18.5l1.5 1.5M18.5 14l1.5 1.5M8 18.5 6.5 20M5.5 14 4 15.5" /></>,
  'Shortcuts and Info': <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5" /><circle cx="12" cy="7.8" r=".6" /></>,
};

export function MenuIcon({ label }: { label: string }) {
  return (
    <svg className="menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[label] ?? <circle cx="12" cy="12" r="7" />}
    </svg>
  );
}
