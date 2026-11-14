import type { ReactNode } from "react";

// Placeholder line icons for condition tiles (Self-Restoration's pick, ReactionPrompt) — drawn in currentColor like
// DamageTypeIcon, so each tile's colour shows through. Swap for real art when there is some.
const PATHS: Record<string, ReactNode> = {
  charmed: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />,
  frightened: <><circle cx="12" cy="12" r="8" /><circle cx="9" cy="10" r="1.2" /><circle cx="15" cy="10" r="1.2" /><path d="M9 16c1-1.5 5-1.5 6 0" /></>,
  poisoned: <><path d="M10 3h4M10.5 3v5L6 17.5A2 2 0 0 0 7.8 20.5h8.4a2 2 0 0 0 1.8-3L13.5 8V3" /><path d="M8 15h8" /></>,
};

export function ConditionIcon({ name, className }: { name: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name.toLowerCase()] ?? <circle cx="12" cy="12" r="7" />}
    </svg>
  );
}
