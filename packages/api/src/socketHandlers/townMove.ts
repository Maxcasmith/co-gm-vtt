import { fightOf } from '../state.ts';
import { walkTown } from '../townZones.ts';
import { logError } from '../logger.ts';
import { inSession, type JoinContext } from './context.ts';

/** Walking my own token on my group's town grid (townZones.ts). The client only draws a move once the server sends it
 * back (`town:moved`), so a refused one needs no undoing. */
export function registerTownMoveHandlers(ctx: JoinContext): void {
  const { socket, campaignId, player } = ctx;
  socket.on('town:move', ({ gx, gy }) => {
    if (!inSession(ctx) || fightOf(campaignId, player) || !Number.isInteger(gx) || !Number.isInteger(gy)) return;
    walkTown(campaignId, player, { gx, gy }).catch(err => logError('townMove', err));
  });
}
