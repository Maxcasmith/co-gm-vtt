// The shop overlay's two asks (api shops/): a trade, and a haggle. Refusals come back as a chat notice and the
// overlay is refreshed either way, so a stale screen catches up.
import type { HaggleSkill, ShopProposal } from 'shared';
import { collect, commission, trade } from '@/shops/trade.ts';
import { haggle } from '@/shops/haggle.ts';
import type { JoinContext } from './context.ts';
import { inSession } from './context.ts';

export function registerShopHandlers(ctx: JoinContext): void {
  const { socket, campaignId } = ctx;
  const refuse = (text: string | null) => { if (text) socket.emit('chat:message', { text, senderName: 'System', timestamp: Date.now() }); };

  socket.on('shop:trade', ({ characterId, proposal }: { characterId: string; proposal: ShopProposal }) => {
    if (characterId !== ctx.charId || !inSession(ctx)) return; // only your own character (the socket's bound identity)
    void trade(campaignId, characterId, proposal).then(refuse);
  });

  socket.on('shop:haggle', ({ characterId, proposal, skill }: { characterId: string; proposal: ShopProposal; skill: HaggleSkill }) => {
    if (characterId !== ctx.charId || !inSession(ctx)) return;
    void haggle(campaignId, characterId, proposal, skill).then(refuse);
  });

  socket.on('shop:commission', ({ characterId, recipeId }: { characterId: string; recipeId: string }) => {
    if (characterId !== ctx.charId || !inSession(ctx)) return;
    void commission(campaignId, characterId, recipeId).then(refuse);
  });

  socket.on('shop:collect', ({ characterId, orderId }: { characterId: string; orderId: string }) => {
    if (characterId !== ctx.charId || !inSession(ctx)) return;
    void collect(campaignId, characterId, orderId).then(refuse);
  });
}
