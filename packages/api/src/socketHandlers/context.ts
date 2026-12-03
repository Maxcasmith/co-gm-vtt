import type { Socket } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents, Player } from 'shared';
import { activeSessions } from '../state.ts';

/** Who a game socket is — set once by the connection guard (index.ts) from a verified login token. */
export interface SocketIdentity {
  player: Player;
  charId: string;
  campaignId: string;
}

/** A co-GM game's GM (socketHandlers/gm.ts): no character, only the game it runs. */
export interface GmIdentity {
  campaignId: string;
  gm: true;
}

export type SocketData = SocketIdentity | GmIdentity;

// Every per-connection handler is registered on connection (see index.ts), so all of them close
// over the same verified identity — passed here as one context object.
export interface JoinContext extends SocketIdentity {
  socket: Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketIdentity>;
}

/**
 * Gate for anything that plays the game (moving, fighting, casting, resting, rolling, levelling
 * up): only while this socket's campaign has a session running. Tells the player why otherwise.
 * Sheet upkeep (equipment, inventory, goals, tactics), notes and chat stay open between sessions.
 */
export function inSession(ctx: JoinContext): boolean {
  if (activeSessions.has(ctx.campaignId)) return true;
  ctx.socket.emit('combat:attack:blocked', { reason: 'No session is running — start the session first' });
  return false;
}
