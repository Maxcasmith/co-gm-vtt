import { useState, type ChangeEvent } from 'react';
import type { StoryboardMusic } from 'shared';
import { Button } from './components/Button/Button.tsx';

const API = `http://${window.location.hostname}:3001`;

interface Props {
  /** The track's route: `/api/campaigns/:id/storyboard-music` or `/api/campaigns/:id/party/:charId/storyboard-music`. */
  endpoint: string;
  headers: Record<string, string>;
  value: StoryboardMusic | null;
  onChange: (music: StoryboardMusic | null) => void;
  /** 'include' for a web GM, whose login cookie proves the seat (coGm/gmFetch.ts). */
  credentials?: RequestCredentials;
}

// A storyboard's one optional track — character creation's Info step and a game's Jukebox page both upload through this.
export default function StoryboardMusicField({ endpoint, headers, value, onChange, credentials = 'omit' }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send(init: RequestInit) {
    setBusy(true);
    setError('');
    const r = await fetch(`${API}${endpoint}`, { ...init, credentials, headers: { 'Content-Type': 'application/json', ...headers } }).catch(() => null);
    const body = await r?.json().catch(() => null) as { music?: StoryboardMusic | null; error?: string } | null;
    setBusy(false);
    if (!r?.ok || !body || body.music === undefined) { setError(body?.error ?? 'Request failed'); return; }
    onChange(body.music);
  }

  function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const dot = file.name.lastIndexOf('.');
    const reader = new FileReader();
    reader.onload = () => void send({ method: 'POST', body: JSON.stringify({
      name: dot > 0 ? file.name.slice(0, dot) : file.name,
      ext: file.name.slice(dot + 1),
      base64: String(reader.result).split(',')[1] ?? '',
    }) });
    reader.readAsDataURL(file);
  }

  return (
    <div className="jukebox-storyboard">
      {value
        ? (
          <div className="jukebox-song">
            <span className="jukebox-song-name">{value.name}</span>
            <audio controls preload="none" src={`${API}${value.url}`} className="jukebox-song-audio" />
            <Button size="sm" variant="outline" color="danger" disabled={busy} onClick={() => void send({ method: 'DELETE' })} aria-label={`Remove ${value.name}`}>Remove</Button>
          </div>
        )
        : <p className="jukebox-empty">No music — the storyboard plays without it.</p>}
      <label className="btn btn--outline btn--secondary btn--sm jukebox-storyboard-upload">
        {busy ? 'Uploading…' : value ? 'Replace' : 'Upload music'}
        <input type="file" accept="audio/*" className="jukebox-file-input" disabled={busy} onChange={upload} />
      </label>
      {error && <p className="modal-error">{error}</p>}
    </div>
  );
}
