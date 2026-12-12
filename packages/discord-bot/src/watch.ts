import type { GameApi } from './api.ts';

// The bot follows the game's own Start/End Session buttons by asking the game (api discord/routes.ts GET session).

export interface SessionHandlers {
  start: (sessionId: string) => Promise<void>;
  end: (sessionId: string) => Promise<void>;
}

/** One ask; call it on a timer. Starts and ends are told once each, in order. */
export function sessionWatcher(api: Pick<GameApi, 'session'>, on: SessionHandlers): () => Promise<void> {
  let current: string | null = null;
  return async () => {
    let now: { active: boolean; sessionId?: string };
    try { now = await api.session(); } catch { return; } // the game is down for a moment: ask again next time
    const next = now.active && now.sessionId ? now.sessionId : null;
    if (next === current) return;
    const ended = current;
    current = next;
    if (ended) await on.end(ended);
    if (next) await on.start(next);
  };
}
