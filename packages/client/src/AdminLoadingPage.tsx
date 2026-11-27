import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { LOADING_TIP_KINDS, type LoadingScreens, type LoadingTipKind } from 'shared';
import AdminPageShell from './AdminPageShell.tsx';
import { Button } from './components/Button/Button.tsx';
import { adminTokenHeader } from './adminAuth.ts';

const API = `http://${window.location.hostname}:3001`;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const KIND_LABELS: Record<LoadingTipKind, string> = { combat: 'Combat tips', dungeon: 'Dungeon tips' };

interface TipListProps {
  title: string;
  tips: string[];
  busy: boolean;
  /** True once the server has the list. */
  onSave: (tips: string[]) => Promise<boolean>;
}

function TipList({ title, tips, busy, onSave }: TipListProps) {
  // Null while nothing is unsaved.
  const [draft, setDraft] = useState<string[] | null>(null);
  const rows = draft ?? tips;

  async function save(next: string[]) {
    setDraft(next);
    if (await onSave(next)) setDraft(null);
  }

  return (
    <section className="loading-admin-section admin-table-card">
      <header className="loading-admin-header">
        <h3 className="loading-admin-title">{title}</h3>
        <Button size="sm" variant="outline" color="secondary" disabled={busy} onClick={() => setDraft([...rows, ''])}>Add tip</Button>
        <Button size="sm" disabled={busy || draft === null} onClick={() => void save(rows)}>Save</Button>
      </header>
      {rows.length === 0
        ? <p className="loading-admin-empty">No tips — this loading screen shows none.</p>
        : (
          <ul className="loading-admin-tips">
            {rows.map((tip, i) => (
              <li key={i} className="loading-admin-tip">
                <textarea
                  className="modal-input loading-admin-input"
                  rows={4}
                  maxLength={300}
                  value={tip}
                  disabled={busy}
                  aria-label={`${title} ${i + 1}`}
                  onChange={e => setDraft(rows.map((t, j) => (j === i ? e.target.value : t)))}
                />
                <Button
                  size="sm"
                  variant="outline"
                  color="danger"
                  disabled={busy}
                  aria-label={`Delete ${title} ${i + 1}`}
                  onClick={() => { if (!tip || window.confirm('Delete this tip? Other unsaved changes in this list are saved too.')) void save(rows.filter((_, j) => j !== i)); }}
                >
                  Delete
                </Button>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}

/** The loading screens' tips and art (api loadingScreens.ts). */
export default function AdminLoadingPage({ adminToken, onHome }: { adminToken: string; onHome: () => void }) {
  const [data, setData] = useState<LoadingScreens | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  async function send(path: string, init: RequestInit = {}): Promise<boolean> {
    setError('');
    setBusy(true);
    const r = await fetch(`${API}/api/loading${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...adminTokenHeader(adminToken) } }).catch(() => null);
    const body = await r?.json().catch(() => null) as LoadingScreens | { error?: string } | null;
    setBusy(false);
    if (!r?.ok || !body) { setError((body as { error?: string } | null)?.error ?? 'Request failed'); return false; }
    setData(body as LoadingScreens);
    return true;
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void send(''); }, []);

  function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_IMAGE_BYTES) { setError('Images are capped at 10 MB'); return; }
    const reader = new FileReader();
    reader.onload = () => void send('/images', { method: 'POST', body: JSON.stringify({
      ext: file.name.slice(file.name.lastIndexOf('.') + 1),
      base64: String(reader.result).split(',')[1] ?? '',
    }) });
    reader.readAsDataURL(file);
  }

  return (
    <AdminPageShell title="Loading Screens" onHome={onHome}>
      <div className="loading-admin">
        {error && <p className="modal-error" role="alert">{error}</p>}
        {data && (
          <>
            <p className="loading-admin-empty">Players read these while they wait. Every tip should describe a feature that exists.</p>
            {LOADING_TIP_KINDS.map(kind => (
              <TipList
                key={kind}
                title={KIND_LABELS[kind]}
                tips={data.tips[kind]}
                busy={busy}
                onSave={tips => send(`/tips/${kind}`, { method: 'PUT', body: JSON.stringify({ tips }) })}
              />
            ))}
            <section className="loading-admin-section admin-table-card">
              <header className="loading-admin-header">
                <h3 className="loading-admin-title">Images</h3>
                <Button size="sm" variant="outline" color="secondary" disabled={busy} onClick={() => fileInput.current?.click()}>Add image</Button>
                <input ref={fileInput} type="file" accept=".png,.jpg,.jpeg,.webp" hidden onChange={upload} />
              </header>
              {data.images.length === 0
                ? <p className="loading-admin-empty">No images — the loading screens show tips only.</p>
                : (
                  <ul className="loading-admin-images">
                    {data.images.map((file, i) => (
                      <li key={file} className="loading-admin-image">
                        <img src={`${API}/api/loading/images/${file}`} alt={`Loading art ${i + 1}`} loading="lazy" />
                        <Button
                          size="sm"
                          variant="outline"
                          color="danger"
                          disabled={busy}
                          aria-label={`Delete loading art ${i + 1}`}
                          onClick={() => { if (window.confirm('Permanently delete this image? This cannot be undone.')) void send(`/images/${file}`, { method: 'DELETE' }); }}
                        >
                          Delete
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
            </section>
          </>
        )}
      </div>
    </AdminPageShell>
  );
}
