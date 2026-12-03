import { useState, type ReactNode } from 'react';
import type { CalendarStart, ContinentUpdate, NotePayload } from 'shared';
import { formatCalendarDate } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import Paginated from '../Paginated.tsx';

const NOTES_PER_PAGE = 5;

/** The open place's description: title, a badge, its text, then anything extra (news, voyage options). */
export function PlaceCard({ title, badge, meta, text, children }: { title: string; badge?: ReactNode; meta?: string | undefined; text: string; children?: ReactNode }) {
  return (
    <section className="world-box world-place-desc">
      <header className="world-box-head">
        <h3 className="world-box-title">{title}</h3>
        {badge}
      </header>
      {meta && <p className="world-box-meta">{meta}</p>}
      <p className="world-overview-hook">{text}</p>
      {children}
    </section>
  );
}

/** News from a continent, island chain or sea as it reached the party, newest first. Nothing when there's none. */
export function WorldNews({ updates, calendar }: { updates: ContinentUpdate[]; calendar: CalendarStart | null }) {
  if (!updates.length) return null;
  const dated = (secs: number) => (calendar ? formatCalendarDate(calendar, secs) : `Day ${Math.floor(secs / 86400) + 1}`);
  return (
    <div className="world-news">
      <h4 className="world-box-label">News</h4>
      <ol className="world-notes-list">
        {updates.map((u, i) => ({ u, i })).reverse().map(({ u, i }) => (
          <li key={i} className={`world-notes-entry${i === updates.length - 1 ? ' world-notes-entry--latest' : ''}`}>
            <time className="world-notes-date">{dated(u.at)}</time>
            <p className="world-notes-text">{u.text}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The party's own notes about the open place, newest first, a page at a time, with a box to add one. Keys follow
 * the stored (oldest-first) order, so only a newly arrived note mounts and plays its arrival. */
export function PartyNotes({ name, notes, onAdd }: { name: string; notes: NotePayload[]; onAdd: (text: string) => void }) {
  const [draft, setDraft] = useState('');
  const newestFirst = notes.map((n, i) => ({ n, i })).reverse();
  const fetchPage = async (page: number, size: number) => ({ items: newestFirst.slice((page - 1) * size, page * size), total: newestFirst.length });
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    onAdd(text);
    setDraft('');
  }
  return (
    <section className="world-box world-notes" aria-label={`Party notes on ${name}`}>
      <header className="world-box-head"><h4 className="world-box-label">Party notes</h4></header>
      <Paginated fetchPage={fetchPage} pageSize={NOTES_PER_PAGE} reloadKey={notes.length}>
        {items => (
          <div className="world-notes-scroll">
            {items.length ? (
              <ol className="world-notes-list">
                {items.map(({ n, i }) => (
                  <li key={i} className={`world-notes-entry${i === notes.length - 1 ? ' world-notes-entry--latest' : ''}`}>
                    <span className="world-notes-date">{n.authorName}</span>
                    <p className="world-notes-text">{n.text}</p>
                  </li>
                ))}
              </ol>
            ) : <p className="world-notes-empty">No notes yet.</p>}
          </div>
        )}
      </Paginated>
      <form className="world-notes-form" onSubmit={submit}>
        <Textarea label={`Add a note about ${name}`} rows={2} value={draft} onChange={e => setDraft(e.target.value)} />
        <Button type="submit" size="sm" disabled={!draft.trim()}>Add note</Button>
      </form>
    </section>
  );
}
