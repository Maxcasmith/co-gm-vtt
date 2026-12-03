// The NPCs travelling with the party (api /allies): read on joining, and again whenever the server says one joined or
// left (party:allies:changed, sent by savePartyAllies) — that one also toasts who joined and who left.
import { useCallback, useEffect, useRef, useState } from 'react';
import { on } from './events.ts';
import { genId } from './genId.ts';

const API = `http://${window.location.hostname}:3001`;
const TOAST_MS = 8500;

/** An NPC travelling with the party. `owner`: the player whose ally it is; `tradable`: recruited, not summoned. */
export interface Ally { id: string; name: string; portraitSrc?: string; owner?: string; tradable?: true }
export interface AllyNotice { id: string; name: string; joined: boolean }

export const allyPortrait = (a: Ally) => a.portraitSrc && `${API}${a.portraitSrc}`;

export function useAllies(campaignId: string): { allies: Ally[]; notices: AllyNotice[] } {
  const [allies, setAllies] = useState<Ally[]>([]);
  const [notices, setNotices] = useState<AllyNotice[]>([]);
  const known = useRef<Ally[] | null>(null);

  const refresh = useCallback((announce: boolean) => {
    fetch(`${API}/api/campaigns/${campaignId}/allies`).then(r => r.json()).then((next: Ally[]) => {
      const before = known.current;
      known.current = next;
      setAllies(next);
      if (!announce || !before) return;
      const fresh = [
        ...next.filter(a => !before.some(b => b.id === a.id)).map(a => ({ id: genId(), name: a.name, joined: true })),
        ...before.filter(b => !next.some(a => a.id === b.id)).map(b => ({ id: genId(), name: b.name, joined: false })),
      ];
      setNotices(prev => [...prev, ...fresh]);
      fresh.forEach(n => setTimeout(() => setNotices(prev => prev.filter(x => x.id !== n.id)), TOAST_MS));
    }).catch(() => { /* kept as they were — the next change reads them again */ });
  }, [campaignId]);

  useEffect(() => refresh(false), [refresh]);
  useEffect(() => on('vtt:allies:changed', () => refresh(true)), [refresh]);
  return { allies, notices };
}

/** Joined / Left the party cards, for the corner notification stack. */
export function AllyNotices({ notices }: { notices: AllyNotice[] }) {
  return notices.map(n => (
    <div key={n.id} className={`item-notification ${n.joined ? 'item-notification--ally' : 'item-notification--ally-left'}`}>
      <span className="item-notification-label">{n.joined ? 'Joined the party' : 'Left the party'}</span>
      <span className="item-notification-name">{n.name}</span>
    </div>
  ));
}
