import { useEffect, useState } from 'react';
import type { Platform } from './AppMetaContext.tsx';
import { Button } from './components/Button/Button.tsx';
import { gmHeaders } from './coGm/gmLogin.ts';
import { withLogin } from './sessionControl.ts';
import './styles/discord-bot.css';

// The game owner links their Discord bot (docs/CO-GM.md "Discord bot"; api discord/routes.ts). The bot runs on the
// owner's own machine; the key is shown once and only its hash is kept.

const API = `http://${window.location.hostname}:3001`;

interface Props {
  campaignId: string;
  platform: Platform;
}

export default function DiscordBotPanel({ campaignId, platform }: Props) {
  const [linked, setLinked] = useState<boolean | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const url = `${API}/api/campaigns/${encodeURIComponent(campaignId)}/discord`;
  // The owner's login on the web; a co-GM GM's lobby login when that's how they sat down.
  const init = (method = 'GET'): RequestInit => ({ method, headers: gmHeaders(campaignId) });

  useEffect(() => {
    let live = true;
    withLogin(url, init(), platform)
      .then(r => r.ok ? r.json() as Promise<{ linked: boolean }> : { linked: false })
      .then(r => { if (live) setLinked(r.linked); })
      .catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- init is rebuilt each render from campaignId, which url tracks
  }, [url, platform]);

  const makeKey = async () => {
    setError(null);
    const res = await withLogin(`${url}/key`, init('POST'), platform).catch(() => null);
    const body = await res?.json().catch(() => ({})) as { key?: string; error?: string } | undefined;
    if (!res?.ok || !body?.key) { setError(body?.error ?? 'The bot key could not be made.'); return; }
    setKey(body.key);
    setLinked(true);
  };

  return (
    <section className="discord-bot" aria-label="Discord bot">
      <p>
        The bot runs on your own machine, joins your voice channel when a session starts and writes down what each
        player says as their hero. When the session ends, the notes from the call go into the session triage.
      </p>
      {linked === false && <p>No bot linked yet.</p>}
      {linked && !key && <p>A bot is linked. Making a new key means the old key stops working.</p>}
      {key && (
        <div className="discord-bot-key">
          <p>Paste these into the bot&apos;s settings. The key is shown only once.</p>
          <label>Game id <input className="modal-input" aria-label="Game id" readOnly value={campaignId} /></label>
          <label>Bot key <input className="modal-input" aria-label="Bot key" readOnly value={key} onFocus={e => e.currentTarget.select()} /></label>
          <Button variant="outline" color="secondary" onClick={() => void navigator.clipboard?.writeText(key)}>Copy Key</Button>
        </div>
      )}
      {linked !== null && <Button onClick={() => void makeKey()}>{linked ? 'New Bot Key' : 'Make Bot Key'}</Button>}
      {error && <p className="gm-refusal" role="alert">{error}</p>}
    </section>
  );
}

/** The panel in its own window, from a full-AI game's menu (a co-GM GM has it in Context, beside the Chronicle). */
export function DiscordBotOverlay({ open, onClose, ...panel }: Props & { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div className="journal-scrim">
      <div className="journal-panel">
        <div className="journal-header">
          <h2 className="journal-title">Discord Bot</h2>
          <Button variant="outline" color="secondary" className="sheet-close" onClick={onClose} aria-label="Close">×</Button>
        </div>
        <DiscordBotPanel {...panel} />
      </div>
    </div>
  );
}
