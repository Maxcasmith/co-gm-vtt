import { useEffect, useState } from 'react';
import type { LocationDetail } from 'shared';
import { Button } from '../components/Button/Button.tsx';

interface Props {
  /** Null while the panel's place is still loading. */
  detail: LocationDetail | null;
  onClose: () => void;
  onSelect: (slug: string) => void;
  onPlanRoute: () => void;
  onAddNote: (text: string) => void;
}

const KIND_LABEL: Record<LocationDetail['kind'], string> = { region: 'Region', settlement: 'Settlement', site: 'Site' };

/** A place's (or region's) side panel on the world map — what the party knows about it. */
export default function LocationPanel({ detail, onClose, onSelect, onPlanRoute, onAddNote }: Props) {
  const [note, setNote] = useState('');

  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') onClose(); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function addNote(e: React.FormEvent) {
    e.preventDefault();
    const text = note.trim();
    if (!text) return;
    onAddNote(text);
    setNote('');
  }

  return (
    <aside className="place-panel" aria-label={detail ? detail.name : 'Loading place'}>
      <div className="place-panel-header">
        <div>
          <h2 className="place-panel-title">{detail?.name ?? '…'}</h2>
          {detail && (
            <p className="place-panel-kind">
              {KIND_LABEL[detail.kind]}{detail.kind !== 'region' && (detail.visited ? ' · Visited' : ' · Not yet visited')}
            </p>
          )}
        </div>
        <Button variant="outline" color="secondary" className="sheet-close" onClick={onClose} aria-label="Close">×</Button>
      </div>

      {detail && (
        <div className="place-panel-body">
          {(detail.parent || detail.region) && (
            <nav className="place-panel-trail" aria-label="Where this is">
              {[detail.region, detail.parent].filter(p => p !== undefined).map(p => (
                <Button key={p.slug} variant="ghost" color="secondary" size="sm" onClick={() => onSelect(p.slug)}>{p.name}</Button>
              ))}
            </nav>
          )}

          {detail.kind !== 'region' && <Button size="sm" onClick={onPlanRoute}>Plan route here</Button>}

          {detail.description && <p className="place-panel-text">{detail.description}</p>}

          {detail.sessionNotes && (
            <section>
              <h3 className="place-panel-heading">What's happened here</h3>
              <p className="place-panel-text">{detail.sessionNotes}</p>
            </section>
          )}

          {detail.children.length > 0 && (
            <section>
              <h3 className="place-panel-heading">{detail.kind === 'region' ? 'Places' : 'Places here'}</h3>
              <ul className="place-panel-list">
                {detail.children.map(c => (
                  <li key={c.slug}>
                    <Button variant="ghost" color="secondary" size="sm" onClick={() => onSelect(c.slug)}>
                      {c.name}{c.visited ? '' : ' (not visited)'}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {detail.npcs.length > 0 && (
            <section>
              <h3 className="place-panel-heading">People met</h3>
              <ul className="place-panel-list">
                {detail.npcs.map(n => <li key={n.slug}>{n.name}{n.role && <span className="place-panel-muted"> — {n.role}</span>}</li>)}
              </ul>
            </section>
          )}

          {detail.quests.length > 0 && (
            <section>
              <h3 className="place-panel-heading">Quests</h3>
              <ul className="place-panel-list">
                {detail.quests.map(q => (
                  <li key={q.id}>
                    {q.name}<span className="place-panel-muted"> — {q.status === 'open' ? 'open' : 'resolved'}</span>
                    <p className="place-panel-muted place-panel-quest">{q.description}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h3 className="place-panel-heading">Party notes</h3>
            {detail.notes.length > 0 && (
              <ul className="place-panel-list">
                {detail.notes.map(n => (
                  <li key={`${n.timestamp}-${n.authorName}`}>{n.text}<span className="place-panel-muted"> — {n.authorName}</span></li>
                ))}
              </ul>
            )}
            <form className="place-panel-note" onSubmit={addNote}>
              <label className="place-panel-muted" htmlFor="place-note">Add a note about {detail.name}</label>
              <textarea id="place-note" className="place-panel-input" rows={2} value={note} onChange={e => setNote(e.target.value)} />
              <Button type="submit" size="sm" disabled={!note.trim()}>Add note</Button>
            </form>
          </section>
        </div>
      )}
    </aside>
  );
}
