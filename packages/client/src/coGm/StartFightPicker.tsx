import { useEffect, useState } from 'react';
import type { EnemyRole, GmCreatureOption, GmFightPick } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch } from './gmFetch.ts';

interface Props {
  campaignId: string;
  platform: Platform;
  onStart: (picks: GmFightPick[]) => void;
}

/** "1/2" for a CR below 1, as the books print it. */
const crText = (cr: number) => (cr > 0 && cr < 1 ? `1/${Math.round(1 / cr)}` : String(cr));

/** The GM picks what to fight: catalogue creatures and quick role baselines, how many of each. */
export default function StartFightPicker({ campaignId, platform, onStart }: Props) {
  const [templates, setTemplates] = useState<GmCreatureOption[]>([]);
  const [roles, setRoles] = useState<Exclude<EnemyRole, 'Boss'>[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [find, setFind] = useState('');

  useEffect(() => {
    void gmFetch<{ templates: GmCreatureOption[]; roles: Exclude<EnemyRole, 'Boss'>[] }>(campaignId, 'creatures', platform)
      .then(r => { setTemplates(r.templates); setRoles(r.roles); }, () => {});
  }, [campaignId, platform]);

  const picks: GmFightPick[] = [
    ...templates.filter(t => counts[t.key]).map(t => ({ template: t.key, count: counts[t.key]! })),
    ...roles.filter(r => counts[`role:${r}`]).map(r => ({ role: r, count: counts[`role:${r}`]! })),
  ];
  const shown = templates.filter(t => t.name.toLowerCase().includes(find.trim().toLowerCase()));
  const count = (key: string, label: string) => (
    <label key={key} className="gm-pick">
      <span className="gm-pick-name">{label}</span>
      <input
        type="number" min={0} max={30} className="modal-input gm-pick-count" aria-label={label}
        value={counts[key] ?? 0}
        onChange={e => setCounts(c => ({ ...c, [key]: Math.max(0, Math.floor(Number(e.target.value) || 0)) }))}
      />
    </label>
  );

  return (
    <section className="gm-panel" aria-label="Start a fight">
      <h2 className="gm-panel-title">Start a Fight</h2>
      <input type="search" className="modal-input" aria-label="Find a creature" placeholder="Find a creature…" value={find} onChange={e => setFind(e.target.value)} />
      <div className="gm-pick-list">
        {shown.map(t => count(t.key, `${t.name} (CR ${crText(t.cr)})`))}
        {roles.map(r => count(`role:${r}`, r))}
      </div>
      <Button disabled={!picks.length} onClick={() => onStart(picks)}>Start Fight</Button>
    </section>
  );
}
