import { useEffect, useState } from 'react';
import type { GmEncounterEntry } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch } from './gmFetch.ts';

interface Props {
  campaignId: string;
  platform: Platform;
  arenas: { id: string; name: string }[];
  /** `arenaId`: a library arena to fight on; omitted, a fresh battle room. */
  onStart: (encounterId: string, arenaId?: string) => void;
}

/** The Encounter Design sidebar's start (docs/CO-GM.md): a saved encounter, on any saved arena — the same fight in as
 * many places as the GM likes. */
export default function RunEncounter({ campaignId, platform, arenas, onStart }: Props) {
  const [entries, setEntries] = useState<GmEncounterEntry[]>([]);
  const [encounterId, setEncounterId] = useState('');
  const [arenaId, setArenaId] = useState('');
  useEffect(() => { void gmFetch<GmEncounterEntry[]>(campaignId, 'encounters', platform).then(setEntries, () => {}); }, [campaignId, platform]);

  return (
    <section className="gm-panel" aria-label="Run an encounter">
      <h2 className="gm-panel-title">Run an Encounter</h2>
      <label className="gm-field">Encounter
        <select className="modal-input" value={encounterId} onChange={e => setEncounterId(e.target.value)}>
          <option value="">Pick a saved encounter…</option>
          {entries.map(e => <option key={e.id} value={e.id}>{`${e.name} (${e.units} creature${e.units === 1 ? '' : 's'})`}</option>)}
        </select>
      </label>
      <label className="gm-field">Arena
        <select className="modal-input" value={arenaId} onChange={e => setArenaId(e.target.value)}>
          <option value="">A fresh battle room</option>
          {arenas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      <Button disabled={!encounterId} onClick={() => onStart(encounterId, arenaId || undefined)}>Start Encounter</Button>
    </section>
  );
}
