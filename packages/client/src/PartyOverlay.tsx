import { useEffect, useState } from 'react';
import { Button } from './components/Button/Button.tsx';
import { dispatch } from './events.ts';
import { allyPortrait, type Ally } from './allies.tsx';

interface Props {
  open: boolean;
  onClose: () => void;
  /** The NPCs travelling with the party (useAllies). */
  allies: Ally[];
  /** Every party member the lobby knows about. */
  roster: string[];
  portraitUrls: Record<string, string>;
  /** This session's dead — left out of the party shown. */
  dead: Set<string>;
  /** Your own character — not one you can pick. */
  self: string;
  /** Who you could trade with now (players online and allies, in your group) — the sidebar's Trade. */
  tradePartners: { id: string; name: string }[];
  /** Why trading is off with anyone right now (no session, a fight), or null. */
  tradeOff: string | null;
}

function Portrait({ name, portrait }: { name: string; portrait?: string | undefined }) {
  return (
    <div className="party-view-portrait">
      {portrait
        ? <img src={portrait} alt={name} />
        : <span className="party-view-initial" aria-hidden="true">{name[0]?.toUpperCase()}</span>}
    </div>
  );
}

/** A party member; `onPick` makes them a button that opens their sidebar. */
function Member({ name, portrait, onPick }: { name: string; portrait?: string | undefined; onPick?: (() => void) | undefined }) {
  const body = <><Portrait name={name} portrait={portrait} /><span className="party-view-name">{name}</span></>;
  return (
    <li className="party-view-member">
      {onPick ? <button type="button" className="party-view-pick" onClick={onPick}>{body}</button> : body}
    </li>
  );
}

/** The party at a glance: the living player characters, then the NPCs travelling with them. */
export default function PartyOverlay({ open, onClose, allies, roster, portraitUrls, dead, self, tradePartners, tradeOff }: Props) {
  /** The party member or ally whose sidebar is open. `id`: set when they're one you can trade with now. */
  const [picked, setPicked] = useState<{ name: string; portrait?: string | undefined; id?: string | undefined } | null>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.preventDefault(); if (picked) setPicked(null); else onClose(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, picked]);

  if (!open) return null;
  const living = roster.filter(name => !dead.has(name));
  const tradeWhyNot = picked && (tradeOff ?? (picked.id ? null : `${picked.name} isn't here, or isn't in your group`));
  const trade = () => {
    if (!picked?.id) return;
    setPicked(null);
    onClose();
    dispatch('vtt:trade:open', { withId: picked.id });
  };

  return (
    <div className="journal-scrim">
      <div className="journal-panel party-view-panel">
        <div className="journal-header">
          <h2 className="journal-title">Party</h2>
          <Button variant="outline" color="secondary" className="sheet-close" onClick={onClose} aria-label="Close">×</Button>
        </div>
        <div className="party-view-body">
          <ul className="party-view-grid">
            {living.map(name => <Member key={name} name={name} portrait={portraitUrls[name]} onPick={name === self ? undefined : () => setPicked({ name, portrait: portraitUrls[name], id: tradePartners.find(p => p.name === name)?.id })} />)}
          </ul>
          {allies.length > 0 && (
            <section className="party-view-allies">
              <h3 className="party-view-heading">Travelling with you</h3>
              <ul className="party-view-grid">
                {allies.map(a => <Member key={a.id} name={a.name} portrait={allyPortrait(a)} onPick={a.tradable ? () => setPicked({ name: a.name, portrait: allyPortrait(a), id: tradePartners.find(p => p.id === a.id)?.id }) : undefined} />)}
              </ul>
            </section>
          )}
        </div>
      </div>
      {picked && (
        <aside className="party-side" aria-label={picked.name}>
          <div className="party-side-head">
            <Portrait name={picked.name} portrait={picked.portrait} />
            <span className="party-view-name">{picked.name}</span>
            <Button variant="outline" color="secondary" className="sheet-close" onClick={() => setPicked(null)} aria-label="Close">×</Button>
          </div>
          <ul className="party-side-actions">
            <li>
              <Button variant="outline" className="party-side-action" disabled={!!tradeWhyNot} onClick={trade}>Trade</Button>
              {tradeWhyNot && <p className="party-side-why">{tradeWhyNot}</p>}
            </li>
          </ul>
        </aside>
      )}
    </div>
  );
}
