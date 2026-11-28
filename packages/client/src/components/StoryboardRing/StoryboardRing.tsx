import type { ReactNode } from 'react';
import './StoryboardRing.css';

/** A portrait wrapped in its storyboard's progress: a red arc while it's being made, green once done.
 * `fraction` undefined = no ring (storyboards off, or every one already finished). */
export function StoryboardRing({ fraction, children }: { fraction?: number; children: ReactNode }) {
  if (fraction === undefined) return <>{children}</>;
  const done = fraction >= 1;
  const label = done ? 'Storyboard ready' : `Storyboard ${Math.round(fraction * 100)}% made`;
  return (
    <span className="storyboard-ring">
      {children}
      <svg className="storyboard-ring-svg" viewBox="0 0 40 40" data-done={done} role="img" aria-label={label}>
        <circle className="storyboard-ring-track" cx="20" cy="20" r="18" />
        <circle className="storyboard-ring-arc" cx="20" cy="20" r="18" pathLength={1} strokeDasharray="1" strokeDashoffset={1 - Math.min(1, Math.max(0, fraction))} />
      </svg>
    </span>
  );
}
