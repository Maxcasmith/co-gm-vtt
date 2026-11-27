import { useEffect, useState, type FormEvent } from 'react';
import { Button } from './components/Button/Button.tsx';
import { Input } from './components/Input/Input.tsx';

const API = `http://${window.location.hostname}:3001`;

interface XpRow { id: string; name: string; level: number; xp: number }

/** Dev Tools' XP setter, one row per party member. */
export function DevXpPanel({ campaignId }: { campaignId: string }) {
  const [party, setParty] = useState<XpRow[] | null>(null);
  const [saves, setSaves] = useState(0); // bumped after a save so the rows reload

  useEffect(() => {
    let live = true;
    fetch(`${API}/api/debug/xp/${campaignId}`)
      .then(r => (r.ok ? r.json() as Promise<XpRow[]> : null))
      .then(d => { if (live) setParty(d); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [campaignId, saves]);

  const save = (e: FormEvent<HTMLFormElement>, characterId: string) => {
    e.preventDefault();
    const xp = new FormData(e.currentTarget).get('xp');
    fetch(`${API}/api/debug/xp/${campaignId}/${characterId}/${xp}`, { method: 'POST' })
      .then(() => setSaves(n => n + 1))
      .catch(() => undefined);
  };

  return (
    <div className="dev-section">
      <span className="settings-toggle-label">Experience</span>
      <span className="settings-toggle-desc">Set each hero's total XP.</span>
      {party?.map(p => (
        <form key={p.id} className="dev-xp-row" onSubmit={e => save(e, p.id)}>
          <Input key={p.xp} label={`${p.name} (level ${p.level})`} name="xp" type="number" min={0} step={1} required defaultValue={p.xp} />
          <Button type="submit" size="sm" variant="outline" color="secondary" aria-label={`Set ${p.name}'s XP`}>Set XP</Button>
        </form>
      ))}
      {!party && <span className="settings-toggle-desc">Unavailable (DEBUG_MODE off?).</span>}
    </div>
  );
}
