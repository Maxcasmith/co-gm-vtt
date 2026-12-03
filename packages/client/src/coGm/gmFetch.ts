import type { Platform } from '../AppMetaContext.tsx';

const API = `http://${window.location.hostname}:3001`;

/** A GET from the GM-only routes (api coGm/gmRoutes.ts): the login cookie proves the GM on the web; on desktop the
 * host machine does. There the API answers any origin with `*`, and a browser refuses a request with credentials
 * against `*` — so desktop sends none, as the GM's socket (GmGamePage.tsx). */
export async function gmFetch<T>(campaignId: string, what: 'creatures' | 'items', platform: Platform): Promise<T> {
  const res = await fetch(`${API}/api/campaigns/${campaignId}/gm/${what}`, { credentials: platform === 'web' ? 'include' : 'omit' });
  if (!res.ok) throw new Error(`gm/${what}: ${res.status}`);
  return res.json() as Promise<T>;
}
