import { useEffect, useState } from 'react';
import { classLabel, type Character, type SpellAcEffect } from 'shared';
import { API } from '../characterSheet/helpers.tsx';
import GmCharacterSheet, { portraitOf } from './GmCharacterSheet.tsx';
import '../styles/gm-party.css';

interface Props {
  campaignId: string;
  /** Changes whenever something happened at the table (a line said, a roll, a save): the sheets are read again. */
  version: string;
  /** Spells holding each hero's AC up now, by character id, as the server says. */
  acEffects: Record<string, SpellAcEffect[]>;
  /** The hero open, by character id; null opens the first. */
  open: string | null;
  onOpen: (id: string) => void;
}

/** The Party window (docs/CO-GM.md, Party): every hero, this session's fallen too, and the open one's character sheet. */
export default function GmParty({ campaignId, version, acEffects, open, onOpen }: Props) {
  const [party, setParty] = useState<Character[] | null>(null);
  const [sheet, setSheet] = useState<Character | null>(null);
  const [error, setError] = useState(false);
  const id = open ?? party?.[0]?.id ?? null;

  useEffect(() => {
    let live = true;
    fetch(`${API}/api/campaigns/${campaignId}/party?dead=1`).then(r => (r.ok ? r.json() as Promise<Character[]> : Promise.reject(new Error())))
      .then(p => { if (live) { setParty(p); setError(false); } }, () => { if (live) setError(true); });
    return () => { live = false; };
  }, [campaignId, version]);
  // The sheet by itself: only it comes with its hit points worked out.
  useEffect(() => {
    if (!id) return;
    let live = true;
    fetch(`${API}/api/campaigns/${campaignId}/party/${id}`).then(r => (r.ok ? r.json() as Promise<Character> : Promise.reject(new Error())))
      .then(c => { if (live) { setSheet(c); setError(false); } }, () => { if (live) setError(true); });
    return () => { live = false; };
  }, [campaignId, version, id]);

  return (
    <section className="gm-party" aria-label="Party">
      {error && <p className="gm-refusal" role="alert">The party could not be read.</p>}
      {party && !party.length && <p className="gm-hint">No heroes yet. Players make theirs from the lobby.</p>}
      {/* One hero, already open: nothing to pick. */}
      {party && party.some(c => c.id !== id) && (
        <ul className="gm-party-heroes" aria-label="Heroes">
          {party.map(c => {
            const portrait = portraitOf(c);
            return (
              <li key={c.id}>
                <button type="button" className="gm-npc-card" aria-pressed={c.id === id} onClick={() => onOpen(c.id)}>
                  {portrait ? <img className="gm-npc-face" src={portrait} alt="" /> : <span className="gm-npc-face" aria-hidden="true" />}
                  <span className="gm-npc-name">{c.name}</span>
                  <span className="gm-npc-role">{c.deathState ? 'Dead' : classLabel(c)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {sheet && sheet.id === id && <GmCharacterSheet key={sheet.id} c={sheet} acEffects={acEffects[sheet.id] ?? []} />}
    </section>
  );
}
