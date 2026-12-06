import { useState } from 'react';
import { Button } from '../components/Button/Button.tsx';

export interface PartyMember { id: string; name: string; level?: number }

/** XP by hand, to whoever the GM ticks. */
export default function AwardXp({ party, onAward }: { party: PartyMember[]; onAward: (characterIds: string[], amount: number) => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [amount, setAmount] = useState('');
  const xp = Number(amount);
  const ok = picked.size > 0 && Number.isInteger(xp) && xp > 0;
  const toggle = (id: string) => setPicked(p => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n; });

  return (
    <section className="gm-panel" aria-label="Award XP">
      <h2 className="gm-panel-title">Award XP</h2>
      <div className="gm-row">
        {party.map(m => (
          <label key={m.id} className="gm-check">
            <input type="checkbox" checked={picked.has(m.id)} onChange={() => toggle(m.id)} /> {m.name}
          </label>
        ))}
        <Button variant="outline" color="secondary" size="sm" onClick={() => setPicked(new Set(party.map(m => m.id)))}>Everyone</Button>
      </div>
      <div className="gm-row">
        <input type="number" min={1} className="modal-input" aria-label="XP" placeholder="XP" value={amount} onChange={e => setAmount(e.target.value)} />
        <Button disabled={!ok} onClick={() => { onAward(party.filter(m => picked.has(m.id)).map(m => m.id), xp); setAmount(''); }}>Award XP</Button>
      </div>
    </section>
  );
}
