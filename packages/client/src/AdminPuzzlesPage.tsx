import { useState } from 'react';
import type { PuzzleTemplate } from 'shared';
import AdminPageShell from './AdminPageShell.tsx';
import Paginated, { PageSizeSelect } from './Paginated.tsx';
import { Button } from './components/Button/Button.tsx';
import { adminTokenHeader } from './adminAuth.ts';

const API = `http://${window.location.hostname}:3001`;

interface Props {
  adminToken: string;
  onHome: () => void;
}

/** The puzzle pool (api dungeon/puzzlePool.ts) — write a puzzle you ran; it's stripped into a template that dungeon
 * generation dresses for each place. Same flow as the plot hook pool (PlotHooksTab.tsx). */
export default function AdminPuzzlesPage({ adminToken, onHome }: Props) {
  const [pageSize, setPageSize] = useState(10);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [newText, setNewText] = useState('');
  const [creating, setCreating] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  // Bumped on delete/save — refetches the current page in place. Bumped as `resetKey` (used as
  // Paginated's `key`) on create instead, which remounts it back to page 1, where a fresh hook lands.
  const [reloadKey, setReloadKey] = useState(0);
  const [resetKey, setResetKey] = useState(0);

  function fetchPage(page: number, pageSize: number) {
    return fetch(`${API}/api/admin/puzzle-templates?page=${page}&pageSize=${pageSize}`, { headers: { ...adminTokenHeader(adminToken) } })
      .then(r => r.json() as Promise<{ items: PuzzleTemplate[]; total: number }>);
  }

  async function createHook() {
    if (!newText.trim() || creating) return;
    setCreating(true);
    setError('');
    try {
      const r = await fetch(`${API}/api/admin/puzzle-templates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminTokenHeader(adminToken) },
        body: JSON.stringify({ rawText: newText }),
      });
      if (!r.ok) { setError('Normalization failed — check the server log.'); return; }
      setNewText('');
      setResetKey(k => k + 1);
    } catch {
      setError('Normalization failed — check the server log.');
    } finally {
      setCreating(false);
    }
  }

  async function saveHook(id: string) {
    const rawText = drafts[id];
    if (!rawText?.trim() || savingId) return;
    setSavingId(id);
    setError('');
    try {
      const r = await fetch(`${API}/api/admin/puzzle-templates/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...adminTokenHeader(adminToken) },
        body: JSON.stringify({ rawText }),
      });
      if (!r.ok) { setError('Re-normalization failed — check the server log.'); return; }
      setReloadKey(k => k + 1);
    } catch {
      setError('Re-normalization failed — check the server log.');
    } finally {
      setSavingId(null);
    }
  }

  async function deleteHook(id: string) {
    if (!window.confirm('Permanently delete this puzzle? This cannot be undone.')) return;
    const r = await fetch(`${API}/api/admin/puzzle-templates/${id}`, {
      method: 'DELETE',
      headers: { ...adminTokenHeader(adminToken) },
    });
    if (r.ok) setReloadKey(k => k + 1);
  }

  function toggle(id: string, rawText: string) {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) { next.delete(id); } else { next.add(id); setDrafts(d => ({ ...d, [id]: d[id] ?? rawText })); }
      return next;
    });
  }

  return (
    <AdminPageShell title="Puzzles" onHome={onHome}>
      <div className="admin-modules-header">
        <h2 className="admin-section-title"><span className="admin-section-sigil" aria-hidden="true">🧩</span>Puzzle Pool</h2>
        <PageSizeSelect value={pageSize} onChange={setPageSize} />
      </div>
      <p className="modal-hint plot-hook-intro">
        Write a puzzle you ran, as you'd tell it — the setting, what barred the way, the clues and where they hid, the answer, what a wrong one cost. It's stripped into a reusable template, and dungeon generation picks from this pool and dresses it for each place.
      </p>

      <div className="admin-table-card admin-table-card--form">
        <div className="modal-form">
          <label className="modal-label">
            New puzzle
            <textarea
              className="modal-textarea"
              rows={6}
              value={newText}
              onChange={e => setNewText(e.target.value)}
              placeholder="e.g. A barred way, a mechanism beside it, clues hidden in other rooms that explain it, and what a wrong guess cost..."
            />
          </label>
        </div>
        {error && <p className="admin-error">{error}</p>}
        <div className="modal-actions">
          <Button onClick={() => void createHook()} disabled={!newText.trim() || creating}>
            {creating ? 'Normalizing…' : 'Normalize & Save'}
          </Button>
        </div>
      </div>

      <Paginated key={resetKey} fetchPage={fetchPage} pageSize={pageSize} reloadKey={reloadKey}>
        {hooks => hooks.length === 0 ? (
          <div className="admin-table-card"><p className="admin-empty">No puzzles yet.</p></div>
        ) : (
          <div className="tiles-accordion">
            {hooks.map(hook => {
              const isOpen = expanded.has(hook.id);
              return (
                <div key={hook.id} className="tiles-accordion-item">
                  <div className="tiles-accordion-header">
                    <Button variant="ghost" className="tiles-accordion-toggle" onClick={() => toggle(hook.id, hook.rawText)} aria-expanded={isOpen}>
                      <span className="tiles-accordion-caret">{isOpen ? '▾' : '▸'}</span>
                      <span className="tiles-accordion-name">{hook.title}</span>
                      <span className="admin-module-counts">{hook.difficulty} · {hook.layers.length} layer{hook.layers.length === 1 ? '' : 's'} · {hook.usedIn.length} use{hook.usedIn.length === 1 ? '' : 's'}</span>
                    </Button>
                    <Button variant="outline" color="danger" className="tiles-accordion-delete" onClick={() => void deleteHook(hook.id)}>Delete</Button>
                  </div>
                  {isOpen && (
                    <div className="tiles-accordion-body">
                      <div className="modal-form">
                        {hook.builderRole && <p className="modal-hint"><strong>Built by:</strong> {hook.builderRole}</p>}
                        <ol className="plot-hook-beats">
                          {hook.layers.map(layer => (
                            <li key={layer.order}>
                              <strong>{layer.role} · {layer.shape} · {layer.stakes}</strong> — {layer.function}
                              {layer.clueRoles.length > 0 && <> <em>Clues: {layer.clueRoles.join('; ')}</em></>}
                            </li>
                          ))}
                        </ol>
                        <label className="modal-label">
                          Raw text
                          <textarea
                            className="modal-textarea"
                            rows={6}
                            value={drafts[hook.id] ?? hook.rawText}
                            onChange={e => setDrafts(d => ({ ...d, [hook.id]: e.target.value }))}
                          />
                        </label>
                      </div>
                      <div className="modal-actions">
                        <Button
                          variant="outline"
                          color="secondary"
                          onClick={() => void saveHook(hook.id)}
                          disabled={savingId === hook.id || (drafts[hook.id] ?? hook.rawText) === hook.rawText}
                        >
                          {savingId === hook.id ? 'Re-normalizing…' : 'Save & Re-normalize'}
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
    </AdminPageShell>
  );
}
