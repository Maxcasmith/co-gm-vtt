import { useEffect, useState } from 'react';
import { Button } from './components/Button/Button.tsx';

const API = `http://${window.location.hostname}:3001`;

interface Ally { id: string; name: string; portraitSrc?: string }

interface Props {
  open: boolean;
  onClose: () => void;
  campaignId: string;
  /** Every party member the lobby knows about. */
  roster: string[];
  portraitUrls: Record<string, string>;
  /** This session's dead — left out of the party shown. */
  dead: Set<string>;
}

function Member({ name, portrait }: { name: string; portrait?: string | undefined }) {
  return (
    <li className="party-view-member">
      <div className="party-view-portrait">
        {portrait
          ? <img src={portrait} alt={name} />
          : <span className="party-view-initial" aria-hidden="true">{name[0]?.toUpperCase()}</span>}
      </div>
      <span className="party-view-name">{name}</span>
    </li>
  );
}

/** The party at a glance: the living player characters, then the NPCs travelling with them. */
export default function PartyOverlay({ open, onClose, campaignId, roster, portraitUrls, dead }: Props) {
  const [allies, setAllies] = useState<Ally[]>([]);

  // Fetched each time it opens — allies join and leave in play.
  useEffect(() => {
    if (!open) return;
    fetch(`${API}/api/campaigns/${campaignId}/allies`).then(r => r.json()).then(setAllies).catch(() => setAllies([]));
  }, [open, campaignId]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const living = roster.filter(name => !dead.has(name));

  return (
    <div className="journal-scrim">
      <div className="journal-panel party-view-panel">
        <div className="journal-header">
          <h2 className="journal-title">Party</h2>
          <Button variant="outline" color="secondary" className="sheet-close" onClick={onClose} aria-label="Close">×</Button>
        </div>
        <div className="party-view-body">
          <ul className="party-view-grid">
            {living.map(name => <Member key={name} name={name} portrait={portraitUrls[name]} />)}
          </ul>
          {allies.length > 0 && (
            <section className="party-view-allies">
              <h3 className="party-view-heading">Travelling with you</h3>
              <ul className="party-view-grid">
                {allies.map(a => <Member key={a.id} name={a.name} portrait={a.portraitSrc && `${API}${a.portraitSrc}`} />)}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
