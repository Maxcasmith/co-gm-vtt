import { useEffect, useState } from 'react';
import type { PlanningEvent } from 'shared';
import { StreamTabs } from './components/StreamTabs/StreamTabs.tsx';
import { applyPlanningEvent, EMPTY_PLANNING, type PlanningState } from './components/StreamTabs/planningState.ts';

const API = `http://${window.location.hostname}:3001`;
const KEEP = 20;

interface Finished { id: number; label: string; text: string }

/** Dev Tools' window onto the Planning VDM's background passes (NPC memory, triage, ...): what's running
 * now, and the last few that finished with what they wrote. Only subscribes while mounted. */
export function DevPlanningFeed({ campaignId }: { campaignId: string }) {
  const [state, setState] = useState<PlanningState>(EMPTY_PLANNING);
  const [finished, setFinished] = useState<Finished[]>([]);

  useEffect(() => {
    const source = new EventSource(`${API}/api/campaigns/${campaignId}/planning`);
    source.onmessage = e => {
      const evt = JSON.parse(e.data as string) as PlanningEvent;
      setState(prev => {
        if (evt.type === 'end') {
          const done = prev.streams.find(s => s.id === evt.id);
          if (done) setFinished(f => [{ id: done.id, label: done.label, text: done.tail ?? '' }, ...f].slice(0, KEEP));
        }
        return applyPlanningEvent(prev, evt);
      });
    };
    return () => source.close();
  }, [campaignId]);

  return (
    <div className="settings-toggle-row">
      <StreamTabs state={state} />
      {finished.map(f => (
        <details key={f.id}>
          <summary>{f.label}</summary>
          <pre className="stream-output stream-output-raw">{f.text}</pre>
        </details>
      ))}
      {!state.streams.length && !finished.length && <span className="settings-toggle-desc">No background passes yet.</span>}
    </div>
  );
}
