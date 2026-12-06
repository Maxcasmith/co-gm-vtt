import { useState, type ReactNode } from 'react';
import Paginated, { PageSizeSelect } from './Paginated.tsx';
import { Button } from './components/Button/Button.tsx';

/** Reads or writes the pool at `path` (`?page=…`, '', or `/<id>`), relative to the pool's own route. Throws an Error
 * whose message is the server's refusal, when it gives one. */
export type PoolCall = (path: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', body?: unknown) => Promise<unknown>;

interface PoolEntry { id: string; title: string; rawText: string }

interface Props<T extends PoolEntry> {
  /** "plot hook", "puzzle": in the delete prompt. */
  noun: string;
  title: string;
  sigil: string;
  intro: string;
  newLabel: string;
  placeholder: string;
  emptyText: string;
  call: PoolCall;
  /** The line beside an entry's title (beats, layers, uses). */
  counts: (entry: T) => string;
  /** What the normalizer made of it, shown above its prose when opened. */
  details: (entry: T) => ReactNode;
}

const message = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

/** A normalized pool (api plotHookPool.ts, dungeon/puzzlePool.ts): write an entry as prose, the server normalizes it.
 * Admin → Plot Hooks and Admin → Puzzles run it over the shared pool; the co-GM's catalog over the game's own copy
 * (docs/CO-GM.md, chunk 5a). */
export default function PoolEditor<T extends PoolEntry>({ noun, title, sigil, intro, newLabel, placeholder, emptyText, call, counts, details }: Props<T>) {
  const [pageSize, setPageSize] = useState(10);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [newText, setNewText] = useState('');
  const [creating, setCreating] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  // Bumped on delete/save — refetches the current page in place. Bumped as `resetKey` (used as
  // Paginated's `key`) on create instead, which remounts it back to page 1, where a fresh entry lands.
  const [reloadKey, setReloadKey] = useState(0);
  const [resetKey, setResetKey] = useState(0);

  const fetchPage = (page: number, size: number) => call(`?page=${page}&pageSize=${size}`, 'GET') as Promise<{ items: T[]; total: number }>;

  async function create() {
    if (!newText.trim() || creating) return;
    setCreating(true);
    setError('');
    try {
      await call('', 'POST', { rawText: newText });
      setNewText('');
      setResetKey(k => k + 1);
    } catch (err) {
      setError(message(err, 'Normalization failed — check the server log.'));
    } finally {
      setCreating(false);
    }
  }

  async function save(id: string) {
    const rawText = drafts[id];
    if (!rawText?.trim() || savingId) return;
    setSavingId(id);
    setError('');
    try {
      await call(`/${id}`, 'PUT', { rawText });
      setReloadKey(k => k + 1);
    } catch (err) {
      setError(message(err, 'Re-normalization failed — check the server log.'));
    } finally {
      setSavingId(null);
    }
  }

  async function remove(id: string) {
    if (!window.confirm(`Permanently delete this ${noun}? This cannot be undone.`)) return;
    try {
      await call(`/${id}`, 'DELETE');
      setReloadKey(k => k + 1);
    } catch (err) {
      setError(message(err, 'Delete failed — check the server log.'));
    }
  }

  function toggle(id: string, rawText: string) {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) { next.delete(id); } else { next.add(id); setDrafts(d => ({ ...d, [id]: d[id] ?? rawText })); }
      return next;
    });
  }

  return (
    <>
      <div className="admin-modules-header">
        <h2 className="admin-section-title"><span className="admin-section-sigil" aria-hidden="true">{sigil}</span>{title}</h2>
        <PageSizeSelect value={pageSize} onChange={setPageSize} />
      </div>
      <p className="modal-hint plot-hook-intro">{intro}</p>

      <div className="admin-table-card admin-table-card--form">
        <div className="modal-form">
          <label className="modal-label">
            {newLabel}
            <textarea className="modal-textarea" rows={6} value={newText} onChange={e => setNewText(e.target.value)} placeholder={placeholder} />
          </label>
        </div>
        {error && <p className="admin-error">{error}</p>}
        <div className="modal-actions">
          <Button onClick={() => void create()} disabled={!newText.trim() || creating}>
            {creating ? 'Normalizing…' : 'Normalize & Save'}
          </Button>
        </div>
      </div>

      <Paginated key={resetKey} fetchPage={fetchPage} pageSize={pageSize} reloadKey={reloadKey}>
        {entries => entries.length === 0 ? (
          <div className="admin-table-card"><p className="admin-empty">{emptyText}</p></div>
        ) : (
          <div className="tiles-accordion">
            {entries.map(entry => {
              const isOpen = expanded.has(entry.id);
              return (
                <div key={entry.id} className="tiles-accordion-item">
                  <div className="tiles-accordion-header">
                    <Button variant="ghost" className="tiles-accordion-toggle" onClick={() => toggle(entry.id, entry.rawText)} aria-expanded={isOpen}>
                      <span className="tiles-accordion-caret">{isOpen ? '▾' : '▸'}</span>
                      <span className="tiles-accordion-name">{entry.title}</span>
                      <span className="admin-module-counts">{counts(entry)}</span>
                    </Button>
                    <Button variant="outline" color="danger" className="tiles-accordion-delete" onClick={() => void remove(entry.id)}>Delete</Button>
                  </div>
                  {isOpen && (
                    <div className="tiles-accordion-body">
                      <div className="modal-form">
                        {details(entry)}
                        <label className="modal-label">
                          Raw text
                          <textarea className="modal-textarea" rows={6} value={drafts[entry.id] ?? entry.rawText} onChange={e => setDrafts(d => ({ ...d, [entry.id]: e.target.value }))} />
                        </label>
                      </div>
                      <div className="modal-actions">
                        <Button variant="outline" color="secondary" onClick={() => void save(entry.id)}
                          disabled={savingId === entry.id || (drafts[entry.id] ?? entry.rawText) === entry.rawText}>
                          {savingId === entry.id ? 'Re-normalizing…' : 'Save & Re-normalize'}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Paginated>
    </>
  );
}
