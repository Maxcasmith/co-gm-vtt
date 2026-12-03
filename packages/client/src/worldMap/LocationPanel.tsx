import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { LocationDetail, NotePayload } from 'shared';
import { Button } from '../components/Button/Button.tsx';

interface Props {
  /** The place shown: null while it loads, undefined for a hex with no place on it. */
  detail: LocationDetail | null | undefined;
  /** The title when there is no place — the hex's terrain. */
  fallbackTitle: string;
  /** The open hex's region, shown under the title. Undefined off every region: "Uncharted wilds". */
  region?: { slug: string; name: string } | undefined;
  /** The clicked hex's facts (terrain, crossing time, what's in sight), above the place's details. */
  children?: ReactNode;
  /** Party notes about the place, or about the hex when there is no place. */
  notes: NotePayload[];
  onClose: () => void;
  onSelect: (slug: string) => void;
  onAddNote: (text: string) => void;
  /** Title only — nothing known to show (the town map's undiscovered buildings). */
  bare?: boolean | undefined;
  /** No party notes — the panel is showing something notes can't attach to (a town's street). */
  noNotes?: boolean | undefined;
  /** The right HUD rail's slot (GamePage) — the panel renders there so it slides with the side journal. Inline when absent. */
  host?: HTMLElement | null | undefined;
}

export const KIND_LABEL: Record<LocationDetail['kind'], string> = { region: 'Region', settlement: 'Settlement', site: 'Site' };

/** The world map's side panel — the clicked hex and what the party knows about the place (or
 * region) on it. The town map opens it for a clicked building. */
export default function LocationPanel({ detail, fallbackTitle, region, children, notes, onClose, onSelect, onAddNote, bare, noNotes, host }: Props) {
  const [note, setNote] = useState('');
  // The region is in the header, so the trail leaves it out.
  const trail = [detail?.region, detail?.parent].filter(p => p !== undefined).filter(p => p.slug !== region?.slug);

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

  const panel = (
    <aside className="place-panel" aria-label={detail === null ? 'Loading place' : detail?.name ?? fallbackTitle}>
      <div className="place-panel-header">
        <div>
          <h2 className="place-panel-title">{detail === null ? '…' : detail?.name ?? fallbackTitle}</h2>
          {bare ? null : region ? (
            <Button variant="ghost" color="secondary" size="sm" className="place-panel-region" onClick={() => onSelect(region.slug)}>{region.name}</Button>
          ) : detail !== null && detail?.kind !== 'region' && (
            <p className="place-panel-region">Uncharted wilds — no known region</p>
          )}
          {detail && (
            <p className="place-panel-kind">
              {KIND_LABEL[detail.kind]}{detail.kind !== 'region' && (detail.visited ? ' · Visited' : ' · Not yet visited')}
            </p>
          )}
        </div>
        <Button variant="outline" color="secondary" className="sheet-close" onClick={onClose} aria-label="Close">×</Button>
      </div>

      {!bare && (children || detail !== null) && (
        <div className="place-panel-body">
          {children}
          {detail && <>
            {trail.length > 0 && (
              <nav className="place-panel-trail" aria-label="Where this is">
                {trail.map(p => (
                  <Button key={p.slug} variant="ghost" color="secondary" size="sm" onClick={() => onSelect(p.slug)}>{p.name}</Button>
                ))}
              </nav>
            )}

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
          </>}
          {detail !== null && !noNotes && (
            <section>
              <h3 className="place-panel-heading">Party notes</h3>
              {notes.length > 0 && (
                <ul className="place-panel-list">
                  {notes.map(n => (
                    <li key={`${n.timestamp}-${n.authorName}`}>{n.text}<span className="place-panel-muted"> — {n.authorName}</span></li>
                  ))}
                </ul>
              )}
              <form className="place-panel-note" onSubmit={addNote}>
                <label className="place-panel-muted" htmlFor="place-note">Add a note about {detail?.name ?? 'this hex'}</label>
                <textarea id="place-note" className="place-panel-input" rows={2} value={note} onChange={e => setNote(e.target.value)} />
                <Button type="submit" size="sm" disabled={!note.trim()}>Add note</Button>
              </form>
            </section>
          )}
        </div>
      )}
    </aside>
  );
  return host ? createPortal(panel, host) : panel;
}
