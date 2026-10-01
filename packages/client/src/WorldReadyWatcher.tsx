import { useCallback, useEffect, useState } from 'react';
import type { Campaign } from 'shared';
import { Toasts, type ToastMessage } from './components/Toast/Toast.tsx';

const API = `http://${window.location.hostname}:3001`;
const POLL_MS = 15000;
// Page changes are full reloads, so which worlds were still building lives in localStorage.
const KEY = 'worlds-building';

function readBuilding(): string[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]; } catch { return []; }
}

function writeBuilding(ids: string[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(ids)); } catch { /* private window — no toast after a reload, nothing worse */ }
}

/** App-wide: a toast when a campaign's background world build finishes. */
export default function WorldReadyWatcher() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const dismiss = useCallback((id: string) => setToasts(ts => ts.filter(t => t.id !== id)), []);

  useEffect(() => {
    async function poll() {
      try {
        const campaigns = await (await fetch(`${API}/api/campaigns`)).json() as Campaign[];
        const wasBuilding = new Set(readBuilding());
        const finished = campaigns.filter(c => wasBuilding.has(c.id) && c.worldStatus === 'ready');
        if (finished.length) setToasts(ts => [...ts, ...finished.map(c => ({ id: c.id, text: `${c.name} — the world is finished.` }))]);
        writeBuilding(campaigns.filter(c => c.worldStatus === 'building').map(c => c.id));
      } catch { /* API down — try again next tick */ }
    }
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => clearInterval(timer);
  }, []);

  return <Toasts toasts={toasts} onDismiss={dismiss} />;
}
