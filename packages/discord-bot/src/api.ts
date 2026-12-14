import type { DiscordMapping, DiscordSeat, VoiceLine } from 'shared';
import type { Config } from './config.ts';

// The game's API, as the bot sees it (api discord/routes.ts): the key alone proves the bot.

export type GameApi = ReturnType<typeof gameApi>;

export function gameApi({ api, gameId, botKey }: Pick<Config, 'api' | 'gameId' | 'botKey'>) {
  const base = `${api}/api/campaigns/${encodeURIComponent(gameId)}/discord`;
  const voice = (sessionId: string) => `voice/${encodeURIComponent(sessionId)}`;
  const call = async <T>(path: string, method = 'GET', body?: unknown): Promise<T> => {
    const res = await fetch(`${base}/${path}`, {
      method,
      headers: { 'x-bot-key': botKey, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = await res.json().catch(() => ({})) as T & { error?: string };
    if (!res.ok) throw new Error(json.error ?? `${method} ${path}: ${res.status}`);
    return json;
  };
  return {
    roster: () => call<DiscordSeat[]>('roster'),
    mapping: () => call<DiscordMapping>('mapping'),
    saveMapping: (mapping: DiscordMapping) => call<DiscordMapping>('mapping', 'PUT', mapping),
    session: () => call<{ active: boolean; sessionId?: string }>('session'),
    /** The session is being recorded; `parts` is how many are already in (a restart mid-session carries on after them). */
    startVoice: (sessionId: string) => call<{ ok: true; parts: number }>(`${voice(sessionId)}/start`, 'POST', {}),
    sendPart: (sessionId: string, n: number, lines: VoiceLine[]) => call<{ ok: true }>(`${voice(sessionId)}/part/${n}`, 'POST', { lines }),
    /** END OF SCRIPT: every part is sent, `parts` of them. */
    endVoice: (sessionId: string, parts: number) => call<{ ok: true }>(`${voice(sessionId)}/end`, 'POST', { parts }),
  };
}
