import { useEffect, useState } from 'react';
import type { GmCreatureOption } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch } from './gmFetch.ts';

/** As the API checks it (api coGm/encounterRoutes.ts searchProblem): 2 to 60 plain characters. */
const MIN = 2, MAX = 60, OK = /^[\p{L}\p{N} '-]+$/u;
/** How long typing pauses before it searches. */
export const SEARCH_PAUSE_MS = 300;

const problemOf = (q: string) => (q.trim().length < MIN ? `Type at least ${MIN} letters` : q.length > MAX ? `Up to ${MAX} letters` : OK.test(q.trim()) ? null : 'Letters, numbers, spaces, apostrophes and hyphens only');
/** "1/2" for a CR below 1, as the books print it. */
export const crText =(cr: number) => (cr > 0 && cr < 1 ? `1/${Math.round(1 / cr)}` : String(cr));

/** The pre-made monster search: the game's bestiary asked by name on the server once typing pauses, never loaded whole. */
export default function MonsterSearch({ campaignId, platform, onPick }: { campaignId: string; platform: Platform; onPick: (key: string) => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<GmCreatureOption[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const problem = q ? problemOf(q) : null;

  useEffect(() => {
    setHits(null); setFailed(null);
    if (!q || problemOf(q)) return;
    let live = true;
    const wait = setTimeout(() => {
      void gmFetch<GmCreatureOption[]>(campaignId, `monsters?q=${encodeURIComponent(q.trim())}`, platform)
        .then(h => live && setHits(h), (err: Error) => live && setFailed(err.message));
    }, SEARCH_PAUSE_MS);
    return () => { live = false; clearTimeout(wait); };
  }, [q, campaignId, platform]);

  return (
    <div className="gm-monster-search">
      <label className="gm-field">Pre-made monster
        <input
          type="search" className="modal-input" placeholder="Search the bestiary by name…" maxLength={MAX}
          value={q} aria-invalid={!!problem} aria-describedby="gm-monster-search-hint" onChange={e => setQ(e.target.value)}
        />
      </label>
      <p id="gm-monster-search-hint" className="gm-hint">{problem ?? failed ?? (hits && !hits.length ? 'No monster by that name' : '')}</p>
      {!!hits?.length && (
        <ul className="gm-monster-hits" aria-label="Monsters found">
          {hits.map(h => (
            <li key={h.key}>
              <button type="button" className="gm-monster-hit" onClick={() => { onPick(h.key); setQ(''); }}>{`${h.name} (CR ${crText(h.cr)}, ${h.size} ${h.type})`}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
