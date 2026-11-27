import { useEffect, useState } from 'react';
import type { EventEffect, EventTrigger, TownCell, WorldEvent } from 'shared';
import { formatWorldTime } from 'shared';
import { eventAreaCellsShown, setEventAreaCells } from './townMap/drawTownMap.ts';
import { Button } from './components/Button/Button.tsx';

const API = `http://${window.location.hostname}:3001`;
const POLL_MS = 3000;

type Pending = WorldEvent & { cells: Array<{ town: string; cells: TownCell[] }> };
interface Data { pending: Pending[]; archive: WorldEvent[] }

const whenOf = (t: EventTrigger) => [
  t.world_time_reached !== undefined && `at ${formatWorldTime(t.world_time_reached)}`,
  t.world_time_before !== undefined && `before ${formatWorldTime(t.world_time_before)}`,
  t.entered_area && `entering ${t.entered_area.anchor} (${t.entered_area.map}, r${t.entered_area.radius})`,
  t.in_area && `in ${t.in_area.anchor} (${t.in_area.map}, r${t.in_area.radius})`,
  t.event_deployed && `after ${t.event_deployed}`,
  t.quest_status && `${t.quest_status.quest} ${t.quest_status.status}`,
  t.party_level_reached !== undefined && `party level ${t.party_level_reached}`,
].filter(Boolean).join(' + ');

const whatOf = (fx: EventEffect) =>
  fx.type === 'notes:add' ? `note on ${fx.entity.slug}: ${fx.body}`
  : fx.type === 'notes:strike' ? `strike ${fx.event}'s note`
  : fx.type === 'quest:update' ? `${fx.quest}: ${fx.entry}`
  : fx.type === 'quest:fail' ? `${fx.quest} fails: ${fx.why}`
  : fx.type === 'events:cancel' ? `cancel ${fx.ids.join(', ')}`
  : fx.type === 'events:add' ? `add ${fx.event.id}`
  : fx.type === 'figures:add' ? `${fx.npcs.join(', ')} outside ${fx.place}`
  : fx.type === 'figures:remove' ? `${fx.event}'s people leave`
  : `consequence call${fx.repeat ? ' (daily)' : ''}`;

function EventRow({ e }: { e: WorldEvent }) {
  return (
    <details>
      <summary className="settings-toggle-label">{e.id} — {e.status}{e.deployedAt !== undefined ? ` ${formatWorldTime(e.deployedAt)}` : ''}{e.learned ? ', learned' : ''}</summary>
      <span className="settings-toggle-desc">When: {e.triggers.map(whenOf).join(' OR ')}</span>
      {e.effects.map((fx, i) => <span key={i} className="settings-toggle-desc">→ {whatOf(fx)}</span>)}
      <span className="settings-toggle-desc">From {e.source}{e.linkedQuest ? `, for ${e.linkedQuest}` : ''} · written {formatWorldTime(e.createdWorld)}</span>
    </details>
  );
}

/** Dev Tools' window onto the campaign's world events (api storyEvents/): pending ones with their triggers and effects,
 * and the latest fired or cancelled. DM eyes only in play. Its toggle tints pending events' town areas on the town map,
 * and stays on after Dev Tools closes so the map behind can be looked at. Polls while mounted. */
export function DevEventsPanel({ campaignId }: { campaignId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [shown, setShown] = useState(eventAreaCellsShown());

  useEffect(() => {
    let live = true;
    const load = () => fetch(`${API}/api/debug/events/${campaignId}`)
      .then(r => (r.ok ? r.json() as Promise<Data> : null))
      .then(d => { if (live) setData(d); })
      .catch(() => undefined);
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [campaignId]);

  useEffect(() => {
    const byTown: Record<string, TownCell[]> = {};
    if (shown) for (const e of data?.pending ?? []) for (const c of e.cells) (byTown[c.town] ??= []).push(...c.cells);
    if (data || !shown) setEventAreaCells(byTown);
  }, [shown, data]);

  return (
    <div className="dev-section">
      <div className="settings-toggle-row">
        <div className="settings-toggle-text">
          <span className="settings-toggle-label">World events</span>
          <span className="settings-toggle-desc">What is set to happen, and what already has. On: pending events' areas are tinted on the town map.</span>
        </div>
        <Button variant="ghost" className={`settings-toggle ${shown ? 'settings-toggle--on' : ''}`} onClick={() => setShown(s => !s)} aria-pressed={shown} aria-label="Show world event areas">
          <span className="settings-toggle-thumb" />
        </Button>
      </div>
      {data && <span className="settings-toggle-label">Pending ({data.pending.length})</span>}
      {data?.pending.map(e => <EventRow key={e.id} e={e} />)}
      {data && data.archive.length > 0 && <span className="settings-toggle-label">Archive (latest {data.archive.length})</span>}
      {data?.archive.map(e => <EventRow key={`${e.id}-${e.status}`} e={e} />)}
      {!data && <span className="settings-toggle-desc">Unavailable (DEBUG_MODE off?).</span>}
    </div>
  );
}
