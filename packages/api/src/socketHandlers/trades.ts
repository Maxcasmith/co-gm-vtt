import { acceptTrade, declineTrade, openTrade, setOffer, setRequest } from '../trades.ts';
import type { JoinContext } from './context.ts';
import { inSession } from './context.ts';

/** Player trades (trades.ts) — always as the socket's own character. A refusal comes back as a toast. */
export function registerTradeHandlers(ctx: JoinContext): void {
  const { socket, campaignId: cid, charId } = ctx;
  const refuse = (reason: string | null) => { if (reason) socket.emit('combat:attack:blocked', { reason }); };
  socket.on('trade:open', ({ withId, itemId }) => { if (inSession(ctx)) void openTrade(cid, charId, withId, itemId).then(refuse); });
  socket.on('trade:offer', ({ tradeId, offer }) => { void setOffer(cid, charId, tradeId, offer).then(refuse); });
  socket.on('trade:request', ({ tradeId, request }) => { void setRequest(cid, charId, tradeId, request).then(refuse); });
  socket.on('trade:accept', ({ tradeId }) => { void acceptTrade(cid, charId, tradeId); });
  socket.on('trade:decline', () => { void declineTrade(cid, charId); });
}
