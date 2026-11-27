import { useEffect, useState } from 'react';
import AdminPageShell from './AdminPageShell.tsx';
import { adminTokenHeader } from './adminAuth.ts';

const API = `http://${window.location.hostname}:3001`;

interface SourceRow {
  id: string;
  label: string;
  alwaysOn: boolean;
  enabled: boolean;
  counts: { spells: number; classes: number; subclasses: number; species: number; backgrounds: number; feats: number };
}

interface Props {
  adminToken: string;
  onHome: () => void;
}

const COUNT_LABELS: [keyof SourceRow['counts'], string][] = [
  ['classes', 'classes'], ['subclasses', 'subclasses'], ['species', 'species'], ['backgrounds', 'backgrounds'], ['feats', 'feats'], ['spells', 'spells'],
];

/** Which rules sources players may pick from — global. The SRD is always on; a character keeps what it already has when its source goes off. */
export default function AdminContentSourcesPage({ adminToken, onHome }: Props) {
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`${API}/api/config/sources`)
      .then(r => r.json())
      .then((rows: SourceRow[]) => setSources(rows))
      .catch(() => setError('Could not load the content sources'));
  }, []);

  async function toggle(id: string) {
    const next = sources.map(s => (s.id === id ? { ...s, enabled: !s.enabled } : s));
    const r = await fetch(`${API}/api/config/sources`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...adminTokenHeader(adminToken) },
      body: JSON.stringify({ enabledSources: next.filter(s => s.enabled).map(s => s.id) }),
    });
    if (!r.ok) { setError('Saving failed'); return; }
    setError('');
    setSources(next);
  }

  return (
    <AdminPageShell title="Content Sources" onHome={onHome}>
      <h2 className="admin-section-title"><span className="admin-section-sigil" aria-hidden="true">📚</span>Content Sources</h2>
      <p className="admin-empty">What players can pick at creation and level-up. Applies to every campaign; reload a game to see a change.</p>
      {error && <p className="admin-error">{error}</p>}
      <div className="admin-table-card">
        <table className="admin-table">
          <thead>
            <tr><th>On</th><th>Source</th><th>Holds</th></tr>
          </thead>
          <tbody>
            {sources.map(s => (
              <tr key={s.id}>
                <td>
                  <label className="feature-checkbox">
                    <input type="checkbox" checked={s.enabled} disabled={s.alwaysOn} onChange={() => void toggle(s.id)} />
                  </label>
                </td>
                <td className="admin-campaign-name">
                  {s.label}
                  {s.alwaysOn && <span className="admin-module-counts">always on</span>}
                </td>
                <td className="admin-module-counts">
                  {COUNT_LABELS.filter(([k]) => s.counts[k] > 0).map(([k, label]) => `${s.counts[k]} ${label}`).join(' · ') || 'nothing yet'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AdminPageShell>
  );
}
