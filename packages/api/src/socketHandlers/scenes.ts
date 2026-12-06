import { cachedMeta } from '../coGm/gateCache.ts';
import { GmRefusal } from '../coGm/refusal.ts';
import { enterScene, sceneOfferFor } from '../coGm/sceneOffer.ts';
import { logError } from '../logger.ts';
import type { JoinContext } from './context.ts';

/** A co-GM game's scenes, from a player's seat (docs/CO-GM.md, chunk 4c): the scene waiting where their group is, on
 * sitting down, and going in with the whole group. */
export function registerSceneHandlers(ctx: JoinContext): void {
  const { socket, campaignId, player } = ctx;
  const coGm = () => cachedMeta(campaignId)?.mode === 'co-gm';
  if (coGm()) void sceneOfferFor(campaignId, player).then(offer => { if (offer) socket.emit('scene:offer', offer); }, err => logError('scene:offer', err));
  socket.on('scene:enter', ({ sceneId } = {} as never) => {
    if (!coGm()) return;
    enterScene(campaignId, player, sceneId).catch(err => {
      if (err instanceof GmRefusal) socket.emit('combat:attack:blocked', { reason: err.message });
      else logError('scene:enter', err);
    });
  });
}
