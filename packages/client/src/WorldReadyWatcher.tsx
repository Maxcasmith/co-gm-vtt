import { useCallback, useEffect, useState } from 'react';
import type { Campaign } from 'shared';
import { Toasts, type ToastMessage } from './components/Toast/Toast.tsx';

const API = `http://${window.location.hostname}:3001`;
const POLL_MS = 15000;
// Page changes are full reloads, so each game's last-seen build status lives in localStorage.
const KEY = 'world-statuses';

type Status = NonNullable<Campaign['worldStatus']>;

function readStatuses(): Record<string, Status> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Status>; } catch { return {}; }
}

function writeStatuses(statuses: Record<string, Status>): void {
  try { localStorage.setItem(KEY, JSON.stringify(statuses)); } catch { /* private window — no toast after a reload, nothing worse */ }
}

/** The notice for a game whose build moved from `was` to `now`, or null. */
function notice(name: string, was: Status, now: Status): string | null {
  if (now === 'failed') return `${name} — generation failed. Retry from its lobby.`;
  if (now === 'building' && (was === 'pending' || was === 'failed')) return `${name} is playable — the rest of the world is still being built.`;
  if (now === 'ready' && was === 'building') return `${name} — the world is finished.`;
  if (now === 'ready') return `${name} is ready to play.`;
  return null;
}

/** App-wide: a toast each time a generated game's build changes state (StatusDot's colours). */
export default function WorldReadyWatcher() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const dismiss = useCallback((id: string) => setToasts(ts => ts.filter(t => t.id !== id)), []);

  useEffect(() => {
    async function poll() {
      try {
        const campaigns = await (await fetch(`${API}/api/campaigns`)).json() as Campaign[];
        const seen = readStatuses();
        const next: Record<string, Status> = {};
        const fresh: ToastMessage[] = [];
        for (const c of campaigns) {
          // Only games still generating are tracked; the green dot clears once a session starts.
          if (!c.worldStatus) continue;
          const was = seen[c.id];
          const text = was && was !== c.worldStatus ? notice(c.name, was, c.worldStatus) : null;
          if (text) fresh.push({ id: `${c.id}:${c.worldStatus}:${Date.now()}`, text });
          if (c.worldStatus !== 'ready') next[c.id] = c.worldStatus;
        }
        if (fresh.length) setToasts(ts => [...ts, ...fresh]);
        writeStatuses(next);
      } catch { /* API down — try again next tick */ }
    }
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => clearInterval(timer);
  }, []);

  return <Toasts toasts={toasts} onDismiss={dismiss} />;
}
