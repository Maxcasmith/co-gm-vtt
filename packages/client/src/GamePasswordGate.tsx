import { useEffect, useState, type ReactNode } from 'react';
import { Button } from './components/Button/Button.tsx';
import { gamePasswordFor, rememberGamePassword } from './login.ts';

const API = `http://${window.location.hostname}:3001`;

// The game-password gate in front of a game's pages (lobby, settings, jukebox, creation, memorial, hall of fame).
// The password this tab already gave is tried silently first, and so is an empty one — a passwordless game skips
// straight past. The API checks it again on every write (api routes/requireGamePassword.ts); this is the door.
export default function GamePasswordGate({ campaignId, children }: { campaignId: string; children: ReactNode }) {
  // null while the silent check is in flight, so nothing renders until we know whether one is needed.
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  async function tryAuth(pw: string): Promise<boolean> {
    try {
      const r = await fetch(`${API}/api/campaigns/${campaignId}/auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pw }),
      });
      const data = await r.json() as { ok?: boolean; error?: string };
      const ok = r.ok && !data.error;
      setAuthed(ok);
      if (ok && pw) rememberGamePassword(campaignId, pw);
      return ok;
    } catch {
      setAuthed(false);
      return false;
    }
  }

  async function submit() {
    setChecking(true);
    setError('');
    if (!(await tryAuth(password))) setError('Invalid password');
    setChecking(false);
  }

  useEffect(() => {
    void tryAuth(gamePasswordFor(campaignId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId]);

  if (authed === null) return null;
  if (authed) return children;

  return (
    <div className="auth-gate">
      <div className="auth-gate-card">
        <h1 className="auth-gate-title">This Game is Locked</h1>
        <p className="auth-gate-sub">Enter the game password to continue.</p>
        <label className="modal-label">
          Game Password
          <input
            className="modal-input"
            type="password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') void submit(); }}
            placeholder="Game password"
            autoFocus
          />
        </label>
        {error && <p className="modal-error">{error}</p>}
        <div className="auth-gate-actions">
          <Button variant="outline" color="secondary" navigate="/">&larr; Back to Game List</Button>
          <Button onClick={() => void submit()} disabled={checking}>
            {checking ? 'Checking…' : 'Enter'}
          </Button>
        </div>
      </div>
    </div>
  );
}
