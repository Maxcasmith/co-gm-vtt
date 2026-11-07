// Downtime (api downtime.ts): opened for everyone once the whole party picked Day in the rest vote. Split the hours until
// 22:00 across your projects — crafting (supplies bought) and copying spells — with no cap per project. The day ends,
// and the clock moves to 22:00, once everyone online has sent theirs.
import { useEffect, useState } from 'react';
import type { Character } from 'shared';
import { workable } from 'shared';
import { on, dispatch } from './events.ts';
import { Button } from './components/Button/Button.tsx';

export default function DowntimeOverlay({ character }: { character: Character }) {
  const [hours, setHours] = useState<number | null>(null);
  const [plan, setPlan] = useState<Record<string, number>>({});
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => on('vtt:downtime:open', d => { setHours(d.hours); setPlan({}); setSent(false); setError(null); }), []);
  useEffect(() => on('vtt:downtime:close', () => setHours(null)), []);
  useEffect(() => on('vtt:downtime:refused', ({ error: e }) => { setError(e); setSent(false); }), []);

  if (hours === null) return null;
  const projects = (character.projects ?? []).filter(workable);
  const used = Object.values(plan).reduce((n, h) => n + h, 0);
  const left = hours - used;
  const set = (id: string, h: number) => setPlan(p => ({ ...p, [id]: h }));

  return (
    <div className="rest-modal">
      <div className="rest-modal-header">
        <span className="rest-modal-title">Downtime — {left} of {hours} hours left</span>
      </div>
      {projects.length === 0 && (
        <p className="rest-day-note">No projects to work on — prepare one in Crafting (supplies bought), or Learn a scroll. Send to spend the day idle.</p>
      )}
      {projects.map(p => {
        const h = plan[p.id] ?? 0;
        const room = p.hoursNeeded - p.hoursDone;
        return (
          <div className="rest-study" key={p.id}>
            <div className="rest-hitdice">
              <span className="rest-study-label">{p.label}</span>
              <div className="rest-hitdice-controls">
                <Button variant="ghost" className="rest-hitdice-btn" aria-label={`Fewer hours on ${p.label}`} disabled={sent || h === 0} onClick={() => set(p.id, h - 1)}>−</Button>
                <span className="rest-hitdice-count">{h}h</span>
                <Button variant="ghost" className="rest-hitdice-btn" aria-label={`More hours on ${p.label}`} disabled={sent || left === 0 || h >= room} onClick={() => set(p.id, h + 1)}>+</Button>
                <Button variant="ghost" className="rest-hitdice-btn" aria-label={`All it needs on ${p.label}`} disabled={sent || left === 0 || h >= room} onClick={() => set(p.id, Math.min(room, h + left))}>»</Button>
              </div>
            </div>
            <progress className="rest-study-progress" value={p.hoursDone + h} max={p.hoursNeeded} aria-label={`${p.label}: ${p.hoursDone + h} of ${p.hoursNeeded} hours`} />
            <span className="rest-hitdice-max">{p.hoursDone} / {p.hoursNeeded} hours done{h ? `, +${h} today` : ''}</span>
          </div>
        );
      })}
      {error && <p className="rest-day-note">{error}</p>}
      <div className="rest-footer">
        <Button disabled={sent} onClick={() => { setSent(true); setError(null); dispatch('vtt:downtime:submit', { plan }); }}>
          {sent ? 'Waiting for the party…' : 'Spend the day'}
        </Button>
      </div>
    </div>
  );
}
