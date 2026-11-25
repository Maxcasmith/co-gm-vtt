import { useEffect, useState } from 'react';

const API = `http://${window.location.hostname}:3001`;
const POLL_MS = 2000;

interface ResolveRow { id: string; name: string; resolve: number; tally: Record<string, number> }

/** Dev Tools' window onto each party member's Resolve meter (the hidden charge behind Heroic Inspiration) and which
 * modes filled it since the server started. Polls while mounted. */
export function DevResolvePanel({ campaignId }: { campaignId: string }) {
  const [data, setData] = useState<{ max: number; party: ResolveRow[] } | null>(null);

  useEffect(() => {
    let live = true;
    const load = () => fetch(`${API}/api/debug/resolve/${campaignId}`)
      .then(r => (r.ok ? r.json() as Promise<{ max: number; party: ResolveRow[] }> : null))
      .then(d => { if (live) setData(d); })
      .catch(() => undefined);
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [campaignId]);

  return (
    <div className="dev-section">
      <span className="settings-toggle-label">Resolve</span>
      <span className="settings-toggle-desc">Each hero's hidden meter: full means Heroic Inspiration is ready. Players never see it.</span>
      {data?.party.map(p => (
        <details key={p.id}>
          <summary className="settings-toggle-label">{p.name}: {Math.floor(p.resolve)} / {data.max}{p.resolve >= data.max ? ' — Heroic Inspiration ready' : ''}</summary>
          <progress className="sheet-xp-bar" max={data.max} value={p.resolve} />
          <span className="settings-toggle-desc">
            {Object.entries(p.tally).sort(([, a], [, b]) => b - a).map(([mode, n]) => `${mode} ${Math.round(n)}`).join(' · ') || 'Nothing earned since the server started.'}
          </span>
        </details>
      ))}
      {!data && <span className="settings-toggle-desc">Unavailable (DEBUG_MODE off?).</span>}
    </div>
  );
}
