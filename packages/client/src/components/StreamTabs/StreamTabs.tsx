import { useEffect, useState } from 'react';
import { formatDuration, intervalToDuration } from 'date-fns';
import type { PlanningStream } from 'shared';
import type { PlanningState } from './planningState.ts';
import './StreamTabs.css';

function humanSecs(secs: number): string {
  const duration = intervalToDuration({ start: 0, end: Math.max(secs, 1) * 1000 });
  return formatDuration(duration, { format: secs >= 3600 ? ['hours', 'minutes'] : secs >= 60 ? ['minutes'] : ['seconds'] });
}

/** How far along a call is and how long it has left — by size once text is flowing, by time before. */
function estimate(s: PlanningStream, now: number): { progress: number; eta: string } {
  const elapsed = Math.max((now - s.startedAt) / 1000, 1);
  const progress = Math.min(0.99, Math.max(s.chars / s.expectedChars, elapsed / s.expectedSecs));
  const left = s.chars > 0 ? (s.expectedChars - s.chars) / (s.chars / elapsed) : s.expectedSecs - elapsed;
  return { progress, eta: left > 1 ? `about ${humanSecs(left)} left` : 'finishing…' };
}

interface Props {
  state: PlanningState;
}

/** Read-only tabs, one per Planning VDM call in flight, each with a progress bar and time left. A tab
 * closes when its call finishes; new calls open new ones. */
export function StreamTabs({ state }: Props) {
  const { streams, world } = state;
  const [selected, setSelected] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!streams.length) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [streams.length]);

  const active = streams.find(s => s.id === selected) ?? streams[0];

  return (
    <div className="stream-tabs">
      {world && (
        <div className="stream-tabs-world">
          <span>World build: {world.done} of {world.total} steps · about {humanSecs(world.etaSecs)} left</span>
          <progress className="stream-tabs-bar" value={world.done} max={world.total} />
        </div>
      )}
      {streams.length > 0 && (
        <>
          <div className="stream-tabs-list" role="tablist">
            {streams.map(s => {
              const { progress, eta } = estimate(s, now);
              return (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  aria-selected={s.id === active?.id}
                  className="stream-tabs-tab"
                  onClick={() => setSelected(s.id)}
                >
                  <span className="stream-tabs-label">{s.label}</span>
                  <progress className="stream-tabs-bar" value={progress} max={1} />
                  <span className="stream-tabs-eta">{eta}</span>
                </button>
              );
            })}
          </div>
          <pre className="stream-output stream-output-raw stream-tabs-panel" role="tabpanel">
            {active?.tail ?? `${active?.chars.toLocaleString() ?? 0} characters written`}
          </pre>
        </>
      )}
    </div>
  );
}
