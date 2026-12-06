// The GM's lobby login for one co-GM game (api coGm/gmLogin.ts): picked from the Character select like a hero, with
// the owner's account password. The token goes in the GM socket's handshake (`gmToken`) and on every GM-only request
// (x-gm-token). Kept apart from heroes' logins (login.ts), under its own key, so nothing that lists those sees it.

const API = `http://${window.location.hostname}:3001`;
const PREFIX = 'vtt-gm-login:';

export function readGmToken(campaignId: string): string | null {
  try { return localStorage.getItem(PREFIX + campaignId) || null; } catch { return null; }
}

export function clearGmLogin(campaignId: string): void {
  try { localStorage.removeItem(PREFIX + campaignId); } catch { /* storage blocked */ }
}

/** Logs the GM in and keeps the token. Throws the server's reason on failure. */
export async function gmLogIn(campaignId: string, password: string): Promise<void> {
  const r = await fetch(`${API}/api/campaigns/${campaignId}/gm/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }),
  });
  const data = await r.json().catch(() => ({})) as { token?: string; error?: string };
  if (!r.ok || !data.token) throw new Error(data.error ?? 'Wrong password');
  try { localStorage.setItem(PREFIX + campaignId, data.token); } catch { /* storage blocked — the GM logs in again next time */ }
}

/** The header proving the GM seat on a GM-only request — none without a lobby login (the cookie or host machine then). */
export function gmHeaders(campaignId: string): Record<string, string> {
  const token = readGmToken(campaignId);
  return token ? { 'x-gm-token': token } : {};
}
