import type { BoardStatus, StoryboardMusic } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { API } from '../coGm/gmFetch.ts';
import { gmHeaders } from '../coGm/gmLogin.ts';

/** One board's routes (api storyboard/editRoutes.ts), at `path` under /boards/:who ('', '/pictures', '/write', '/draw').
 * Throws an Error whose message is the server's refusal. A board not made yet reads as null. */
export type BoardCall = (path: '' | '/pictures' | '/write' | '/draw', method: 'GET' | 'PUT' | 'POST', body?: unknown) => Promise<unknown>;

/** Who's asking: the GM (their lobby login, else their login cookie on the web or the host machine on desktop, as
 * gmFetch.ts), or a hero's own
 * player (their login token). */
export type BoardAuth = { platform: Platform } | { token: string };

export const boardCall = (campaignId: string, who: string, auth: BoardAuth): BoardCall => async (path, method, body) => {
  const res = await fetch(`${API}/api/campaigns/${campaignId}/boards/${who}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...('token' in auth ? { 'x-character-token': auth.token } : gmHeaders(campaignId)) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    credentials: 'platform' in auth && auth.platform === 'web' ? 'include' : 'omit',
  });
  if (res.status === 404 && method === 'GET') return null;
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `boards/${who}${path}: ${res.status}`);
  return res.json();
};

/** A board in the game, as its GM's list shows it (api storyboard/editRoutes.ts GET /:id/boards). */
export interface BoardListing { who: string; name: string; made: boolean; status: BoardStatus; portrait: boolean; music: StoryboardMusic | null }

/** Every board in the game: the GM's only. */
export async function boardList(campaignId: string, platform: Platform): Promise<BoardListing[]> {
  const res = await fetch(`${API}/api/campaigns/${campaignId}/boards`, { headers: gmHeaders(campaignId), credentials: platform === 'web' ? 'include' : 'omit' });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `boards: ${res.status}`);
  return res.json() as Promise<BoardListing[]>;
}
