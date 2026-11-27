import { useEffect, useState } from 'react';
import type { SavedAdventureMeta } from 'shared';
import { Button } from './components/Button/Button.tsx';
import AdminPageShell from './AdminPageShell.tsx';
import DeleteResourcesModal from './DeleteResourcesModal.tsx';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';

const API = `http://${window.location.hostname}:3001`;

interface Props {
  adminToken: string;
  onHome: () => void;
}

export default function AdminSavedAdventuresPage({ adminToken, onHome }: Props) {
  const [adventures, setAdventures]     = useState<SavedAdventureMeta[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<SavedAdventureMeta | null>(null);

  useEffect(() => {
    fetch(`${API}/api/adventures`)
      .then(r => r.json())
      .then((data: SavedAdventureMeta[]) => setAdventures(data))
      .catch(() => setAdventures([]));
  }, []);

  return (
    <>
    <AdminPageShell title="Saved Adventures" onHome={onHome}>
      <h2 className="admin-section-title"><span className="admin-section-sigil" aria-hidden="true">💾</span>Saved Adventures</h2>
      <div className="admin-table-card">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Adventure</th>
              <th>Delete</th>
            </tr>
          </thead>
          <tbody>
            {adventures.length === 0 && (
              <tr><td colSpan={2} className="admin-empty">No saved adventures yet.</td></tr>
            )}
            {adventures.map(a => (
              <tr key={a.slug}>
                <td className="admin-campaign-name">
                  {a.name}{a.building && ' (building…)'}
                  <span className="admin-campaign-id">{a.slug}</span>
                </td>
                <td>
                  <Tooltip as={Button} text={a.building ? 'Still being generated — can be deleted once it\'s finished' : undefined} variant="outline" color="danger" disabled={a.building} onClick={() => setDeleteTarget(a)}>Delete</Tooltip>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AdminPageShell>

    <DeleteResourcesModal
      open={deleteTarget !== null}
      name={deleteTarget?.name ?? ''}
      deleteUrl={`/api/adventures/${deleteTarget?.slug ?? ''}`}
      adminToken={adminToken}
      onClose={() => setDeleteTarget(null)}
      onDeleted={() => {
        if (!deleteTarget) return;
        setAdventures(prev => prev.filter(x => x.slug !== deleteTarget.slug));
      }}
    />
    </>
  );
}
