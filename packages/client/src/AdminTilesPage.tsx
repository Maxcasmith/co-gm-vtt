import { useEffect, useState } from 'react';
import { Button } from './components/Button/Button.tsx';
import AdminPageShell from './AdminPageShell.tsx';
import GenerateTilesetModal from './GenerateTilesetModal.tsx';
import { titleCase } from './adminUtils.ts';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';
import { adminTokenHeader } from './adminAuth.ts';

const API = `http://${window.location.hostname}:3001`;

type TilesetManifest = Record<string, Record<string, string[]>>;

interface Props {
  adminToken: string;
  onHome: () => void;
}

export default function AdminTilesPage({ adminToken, onHome }: Props) {
  const [manifest, setManifest] = useState<TilesetManifest>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [generateOpen, setGenerateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  function fetchManifest() {
    fetch(`${API}/api/tilesets/manifest`)
      .then(r => r.json())
      .then((data: TilesetManifest) => setManifest(data))
      .catch(() => {});
  }

  useEffect(() => { fetchManifest(); }, []);

  function toggle(theme: string) {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(theme)) next.delete(theme); else next.add(theme);
      return next;
    });
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const r = await fetch(`${API}/api/admin/tilesets/${deleteTarget}`, {
        method: 'DELETE',
        headers: { ...adminTokenHeader(adminToken) },
      });
      if (r.ok) {
        setManifest(m => { const n = { ...m }; delete n[deleteTarget]; return n; });
        setDeleteTarget(null);
      }
    } finally {
      setDeleting(false);
    }
  }

  const themes = Object.entries(manifest);

  return (
    <>
    <AdminPageShell title="Tiles" onHome={onHome}>
      <div className="admin-modules-header">
        <h2 className="admin-section-title"><span className="admin-section-sigil" aria-hidden="true">🧱</span>Dungeon Tilesets</h2>
        <Button onClick={() => setGenerateOpen(true)}>+ Generate Tileset</Button>
      </div>

      {themes.length === 0 && (
        <div className="admin-table-card"><p className="admin-empty">No tilesets generated yet.</p></div>
      )}

      <div className="tiles-accordion">
        {themes.map(([theme, allMaterials]) => {
          const { source, source_extended: sourceExtended, ...materials } = allMaterials;
          const isOpen = expanded.has(theme);
          const tileCount = Object.values(materials).reduce((sum, urls) => sum + urls.length, 0);
          return (
            <div key={theme} className="tiles-accordion-item">
              <div className="tiles-accordion-header">
                <Button variant="ghost" className="tiles-accordion-toggle" onClick={() => toggle(theme)} aria-expanded={isOpen}>
                  <span className="tiles-accordion-caret">{isOpen ? '▾' : '▸'}</span>
                  <span className="tiles-accordion-name">{titleCase(theme)}</span>
                  <span className="admin-module-counts">{tileCount} tiles</span>
                </Button>
                <Button variant="outline" color="danger" className="tiles-accordion-delete" onClick={() => setDeleteTarget(theme)}>Delete</Button>
              </div>
              {isOpen && (
                <div className="tiles-accordion-body">
                  {source?.[0] && (
                    <div className="tile-source">
                      <Tooltip text={`Source atlas — ${titleCase(theme)}`}><img
                        src={`${API}${source[0]}`}
                        alt={`Source atlas — ${titleCase(theme)}`}
                        className="tile-source-img"
                      /></Tooltip>
                      <span className="admin-gallery-label">Source Atlas (unmodified AI output)</span>
                    </div>
                  )}
                  {sourceExtended?.[0] && (
                    <div className="tile-source">
                      <Tooltip text={`Source atlas (extended) — ${titleCase(theme)}`}><img
                        src={`${API}${sourceExtended[0]}`}
                        alt={`Source atlas (extended) — ${titleCase(theme)}`}
                        className="tile-source-img"
                      /></Tooltip>
                      <span className="admin-gallery-label">Source Atlas — Extended (unmodified AI output)</span>
                    </div>
                  )}
                  <div className="admin-gallery-grid">
                    {Object.entries(materials).map(([material, urls]) => urls.map(url => (
                      <div key={url} className="admin-gallery-card">
                        <Tooltip text={`${titleCase(material)} — ${titleCase(theme)}`}><img
                          src={`${API}${url}`}
                          alt={`${titleCase(material)} — ${titleCase(theme)}`}
                          className="admin-gallery-img"
                        /></Tooltip>
                        <span className="admin-gallery-label">{titleCase(material)}</span>
                      </div>
                    )))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </AdminPageShell>

    <GenerateTilesetModal
      open={generateOpen}
      adminToken={adminToken}
      onClose={() => setGenerateOpen(false)}
      onGenerated={fetchManifest}
    />

    {deleteTarget && (
      <div className="modal-overlay" onClick={() => !deleting && setDeleteTarget(null)}>
        <dialog className="modal" open onClick={e => e.stopPropagation()}>
          <div className="modal-header">
            <h2 className="modal-title">Delete Tileset</h2>
            <p className="modal-hint">
              Permanently delete the <strong>{titleCase(deleteTarget)}</strong> tileset? This removes all its tiles and the source atlas. This cannot be undone.
            </p>
          </div>
          <div className="modal-actions">
            <Button variant="outline" color="secondary" onClick={() => setDeleteTarget(null)} disabled={deleting}>Cancel</Button>
            <Button variant="outline" color="danger" onClick={() => void confirmDelete()} disabled={deleting}>
              {deleting ? 'Deleting…' : 'Delete'}
            </Button>
          </div>
        </dialog>
      </div>
    )}
    </>
  );
}
