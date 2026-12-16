import type { Platform } from '../AppMetaContext.tsx';
import { gmHeaders } from './gmLogin.ts';

export const API = `http://${window.location.hostname}:3001`;

/** A GM-only path under /api/campaigns/:id/gm/ (api coGm/gmRoutes.ts). */
type GmPath = 'creatures' | 'items' | 'palette' | 'arenas' | `arenas/${string}` | 'uploads' | 'bosses' | `bosses/${string}` | 'encounters' | `encounters/${string}` | `monsters${string}` | `faces${string}` | `unit-types/${string}` | `world/${string}` | `town/${string}` | 'codex' | 'tree' | 'magic-items' | `magic-items/${string}` | `plot-hooks${string}` | `puzzle-templates${string}` | `questlines${string}` | 'settlements' | `chronicle${string}`;

/** A GET from the GM-only routes (api coGm/gmRoutes.ts): the GM's lobby login (x-gm-token) proves the seat, else the
 * login cookie on the web; on desktop the
 * host machine does. There the API answers any origin with `*`, and a browser refuses a request with credentials
 * against `*` — so desktop sends none, as the GM's socket (GmGamePage.tsx). */
export async function gmFetch<T>(campaignId: string, what: GmPath, platform: Platform): Promise<T> {
  const res = await fetch(`${API}/api/campaigns/${campaignId}/gm/${what}`, { headers: gmHeaders(campaignId), credentials: platform === 'web' ? 'include' : 'omit' });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `gm/${what}: ${res.status}`);
  return res.json() as Promise<T>;
}

/** A POST to the GM-only routes, the same way. */
export async function gmPost<T>(campaignId: string, what: GmPath, body: unknown, platform: Platform, method: 'POST' | 'PUT' | 'DELETE' = 'POST'): Promise<T> {
  const res = await fetch(`${API}/api/campaigns/${campaignId}/gm/${what}`, {
    method, headers: { 'Content-Type': 'application/json', ...gmHeaders(campaignId) }, body: JSON.stringify(body), credentials: platform === 'web' ? 'include' : 'omit',
  });
  // A refusal says why (api coGm/refusal.ts): that's what the GM reads.
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `gm/${what}: ${res.status}`);
  return res.json() as Promise<T>;
}
