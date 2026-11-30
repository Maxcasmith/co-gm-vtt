import { useEffect, useState, type ChangeEvent } from 'react';
import { MUSIC_CATEGORIES, MUSIC_CATEGORY_LABELS, type GamePlaylist, type MusicCategory, type Playlist } from 'shared';
import { Button } from './components/Button/Button.tsx';

const API = `http://${window.location.hostname}:3001`;

interface Props {
  /** `/api/music` (the global defaults) or `/api/campaigns/:id/jukebox` (one game's copy). */
  base: string;
  headers?: Record<string, string>;
  /** A game's editor: an edited category shows it's this game's own, with a reset back to the defaults. */
  game?: boolean;
}

// Songs per music category — the admin's global defaults and a game lobby's Jukebox tab both edit through this.
export default function JukeboxEditor({ base, headers = {}, game = false }: Props) {
  const [data, setData] = useState<GamePlaylist>({ playlist: {}, overridden: [] });
  const [busy, setBusy] = useState<MusicCategory | null>(null);
  const [error, setError] = useState('');

  async function send(url: string, init: RequestInit = {}) {
    setError('');
    const r = await fetch(`${API}${url}`, { ...init, headers: { 'Content-Type': 'application/json', ...headers } }).catch(() => null);
    const body = await r?.json().catch(() => null) as GamePlaylist | Playlist | { error?: string } | null;
    if (!r?.ok || !body) { setError((body as { error?: string } | null)?.error ?? 'Request failed'); return; }
    // The global routes answer a bare playlist; a game's answer with which categories it has edited.
    setData('playlist' in body ? body as GamePlaylist : { playlist: body as Playlist, overridden: [] });
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void send(base); }, [base]);

  function upload(cat: MusicCategory, e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const dot = file.name.lastIndexOf('.');
    const reader = new FileReader();
    reader.onload = async () => {
      setBusy(cat);
      await send(`${base}/${cat}`, { method: 'POST', body: JSON.stringify({
        name: dot > 0 ? file.name.slice(0, dot) : file.name,
        ext: file.name.slice(dot + 1),
        base64: String(reader.result).split(',')[1] ?? '',
      }) });
      setBusy(null);
    };
    reader.readAsDataURL(file);
  }

  return (
    <div className="jukebox-editor">
      {error && <p className="modal-error">{error}</p>}
      {/* A game sets its storyboard track in its own Storyboard card (GameJukeboxPage); the category is the admin's default. */}
      {MUSIC_CATEGORIES.filter(cat => !game || cat !== 'storyboard').map(cat => {
        const songs = data.playlist[cat] ?? [];
        const own = game && data.overridden.includes(cat);
        return (
          <section key={cat} className="jukebox-category admin-table-card">
            <header className="jukebox-category-header">
              <h3 className="jukebox-category-title">{MUSIC_CATEGORY_LABELS[cat]}</h3>
              {game && <span className="jukebox-category-source">{own ? 'This game' : 'Defaults'}</span>}
              {own && <Button size="sm" variant="ghost" onClick={() => void send(`${base}/${cat}`, { method: 'DELETE' })}>Reset to defaults</Button>}
              <label className="btn btn--outline btn--secondary btn--sm">
                {busy === cat ? 'Uploading…' : 'Add song'}
                <input type="file" accept="audio/*" className="jukebox-file-input" disabled={busy !== null} onChange={e => upload(cat, e)} />
              </label>
            </header>
            {songs.length === 0
              ? <p className="jukebox-empty">No songs — silence plays here.</p>
              : (
                <ul className="jukebox-songs">
                  {songs.map(s => (
                    <li key={s.id} className="jukebox-song">
                      <span className="jukebox-song-name">{s.name}</span>
                      <audio controls preload="none" src={`${API}${s.url}`} className="jukebox-song-audio" />
                      <Button size="sm" variant="outline" color="danger" onClick={() => void send(`${base}/${cat}/${s.id}`, { method: 'DELETE' })} aria-label={`Remove ${s.name}`}>Remove</Button>
                    </li>
                  ))}
                </ul>
              )}
          </section>
        );
      })}
    </div>
  );
}
