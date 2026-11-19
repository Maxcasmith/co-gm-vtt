import type { ReactNode } from "react";

// Placeholder line icons for the damage-type tiles (DamageTypeTiles) — drawn in currentColor, so each tile's damage colour
// shows through. Swap for real art when there is some.
const PATHS: Record<string, ReactNode> = {
  fire: <path d="M12 3c.5 3.5 4.5 5.5 4.5 10a4.5 4.5 0 0 1-9 0c0-2.5 1.5-3.5 2-6 1 1 1.5 2 1.5 3.5C12.5 8.5 12.5 6 12 3z" />,
  cold: <path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5" />,
  lightning: <path d="M13.5 3 5 13.5h6L10 21l9-11h-6.5z" />,
  thunder: <path d="M5 9v6M9 6v12M13 8v8M17 10.5v3M3 12h1M20 12h1" />,
  acid: <><path d="M12 4c3 4.5 5 7.5 5 10a5 5 0 0 1-10 0c0-2.5 2-5.5 5-10z" /><circle cx="10.5" cy="14.5" r="1" /><circle cx="13.5" cy="12" r=".6" /></>,
  poison: <><path d="M10 3h4M10.5 3v5L6 17.5A2 2 0 0 0 7.8 20.5h8.4a2 2 0 0 0 1.8-3L13.5 8V3" /><path d="M8 15h8" /></>,
  necrotic: <><path d="M12 3a7 7 0 0 0-7 7c0 2.5 1.2 4 2.5 5v3h9v-3c1.3-1 2.5-2.5 2.5-5a7 7 0 0 0-7-7z" /><circle cx="9.5" cy="10.5" r="1.3" /><circle cx="14.5" cy="10.5" r="1.3" /><path d="M10.5 18v2M13.5 18v2" /></>,
  radiant: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" /></>,
  force: <path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z" />,
  psychic: <path d="M12 12c0-1 1-1.5 1.8-1 1.2.7 1 2.6-.3 3.3-2 1-4.3-.6-4.3-2.8 0-3 3.3-4.7 6-3.4 3.4 1.6 3.6 6.4.6 8.6-3.6 2.6-9 .5-9.8-4C5.3 6.7 9.5 3.2 14 4" />,
  bludgeoning: <><path d="M5 9h9v5H5z" /><path d="M14 11.5h2l4 8" /></>,
  piercing: <><path d="M4 20 18 6" /><path d="M13 5h6v6" /></>,
  slashing: <path d="M5 17 15 5M9 19 19 7M7 12l5-6" />,
  // Not damage types: the spell picker's healing and temporary-Hit-Point rows borrow the same icon set.
  healing: <path d="M12 5v14M5 12h14" />,
  temphp: <path d="M12 3l7 3v5.5c0 4.2-3 7.4-7 9.5-4-2.1-7-5.3-7-9.5V6z" />,
};

export function DamageTypeIcon({ type, className }: { type: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[type.toLowerCase()] ?? <circle cx="12" cy="12" r="7" />}
    </svg>
  );
}
