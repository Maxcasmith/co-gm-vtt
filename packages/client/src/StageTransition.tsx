import { useEffect, useRef, useState } from 'react';

export type Stage = 'explore' | 'combat' | 'loading';

const BARS = 6;
const DURATION_MS = 900;

/**
 * Old-JRPG stage change: a flash, black bars slam in from alternating sides, then pull away.
 * Plays whenever `stage` changes (never on mount). Sits above the loading overlays, so a loading
 * screen raised in the same instant is revealed by the bars rather than cut to — no added delay.
 */
export default function StageTransition({ stage }: { stage: Stage }) {
  const prev = useRef(stage);
  const [run, setRun] = useState(0);

  useEffect(() => {
    if (prev.current === stage) return;
    prev.current = stage;
    setRun(n => n + 1);
    const id = setTimeout(() => setRun(0), DURATION_MS);
    return () => clearTimeout(id);
  }, [stage]);

  if (!run) return null;
  return (
    // key restarts the animation if the stage flips again mid-transition
    <div key={run} className="stage-transition" aria-hidden="true">
      <div className="stage-transition-flash" />
      {Array.from({ length: BARS }, (_, i) => (
        <div key={i} className={`stage-transition-bar stage-transition-bar--${i % 2 ? 'right' : 'left'}`} />
      ))}
    </div>
  );
}
