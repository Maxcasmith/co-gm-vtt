import type { Character } from 'shared';
import { isTestBattleRun } from './testBattle.ts';

// A player's login for one campaign: which character, and the login token the API issued for it
// (POST /party/auth or creation). The token is never shown — it goes in the game socket's
// handshake and on the few character requests that need it (portrait upload). Kept in
// localStorage so a refresh or a new tab rejoins without the password; a new login anywhere
// replaces the token, which signs this one out.

const API = `http://${window.location.hostname}:3001`;
const PREFIX = 'vtt-login:';

export interface Login {
  campaignId: string;
  characterId: string;
  /** For the home page's "Continue as" card only — the server stays the source of truth. */
  name: string;
  portraitPath: string;
  token: string;
}

export function readLogin(campaignId: string): Login | null {
  try {
    const raw = localStorage.getItem(PREFIX + campaignId);
    const login = raw ? (JSON.parse(raw) as Login) : null;
    return login?.token ? login : null;
  } catch {
    return null;
  }
}

function saveLogin(login: Login): void {
  try { localStorage.setItem(PREFIX + login.campaignId, JSON.stringify(login)); } catch { /* storage blocked — the player logs in again next time */ }
}

export function clearLogin(campaignId: string): void {
  try { localStorage.removeItem(PREFIX + campaignId); } catch { /* storage blocked */ }
}

/** Every campaign this browser is logged into. */
export function allLogins(): Login[] {
  const out: Login[] = [];
  const stale: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      const id = key.slice(PREFIX.length);
      if (isTestBattleRun(id)) { stale.push(id); continue; } // its campaign is binned on Leave
      const login = readLogin(id);
      if (login) out.push(login);
    }
  } catch { /* storage blocked */ }
  stale.forEach(clearLogin);
  return out;
}

/** The game password this tab entered at the lobby gate — creation and its AI helpers send it along. */
export function gamePasswordFor(campaignId: string): string {
  try { return sessionStorage.getItem(`vtt-game-password:${campaignId}`) ?? ''; } catch { return ''; }
}

export function rememberGamePassword(campaignId: string, password: string): void {
  try { sessionStorage.setItem(`vtt-game-password:${campaignId}`, password); } catch { /* storage blocked */ }
}

/** JSON headers carrying the game password — settings, deleting the game and jukebox edits need it (api requireGamePassword). */
export function gameHeaders(campaignId: string): Record<string, string> {
  return { 'Content-Type': 'application/json', 'x-game-password': gamePasswordFor(campaignId) };
}

function toLogin(campaignId: string, character: Pick<Character, 'id' | 'name' | 'portraitPath'>, token: string): Login {
  return { campaignId, characterId: character.id, name: character.name, portraitPath: character.portraitPath, token };
}

/** Logs `characterId` in with its password (+ the game password) and saves the login. Throws the server's reason on failure. */
export async function logIn(campaignId: string, characterId: string, password: string): Promise<Login> {
  const r = await fetch(`${API}/api/campaigns/${campaignId}/party/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ characterId, password, gamePassword: gamePasswordFor(campaignId) }),
  });
  const data = await r.json() as { token?: string; character?: Character; error?: string };
  if (!r.ok || !data.token || !data.character) throw new Error(data.error ?? 'Invalid character or password');
  const login = toLogin(campaignId, data.character, data.token);
  saveLogin(login);
  return login;
}

/** Saves the login a just-created character came back with. */
export function saveCreatedLogin(campaignId: string, character: Pick<Character, 'id' | 'name' | 'portraitPath'>, token: string): void {
  saveLogin(toLogin(campaignId, character, token));
}
