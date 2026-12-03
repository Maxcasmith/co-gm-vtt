// Ties every request to its game for credits (credits.ts) and the usage log (usage.ts): each socket event and each
// /api/campaigns/:id call runs tagged with its campaign and a fresh CreditGate, so every model call it leads to — however
// deep, and in timers it starts — is charged to that game's owner and checked once against their balance.
// When the gate refuses, the sender is told: a socket gets `credits:exhausted`; an HTTP call that hasn't answered yet
// answers 402 OUT_OF_CREDITS instead of whatever error the route would have sent.
import type { NextFunction, Request, Response } from 'express';
import { OUT_OF_CREDITS } from 'shared';
import { canSpend } from './credits.ts';
import { signedInUser } from './gameOwner.ts';
import type { JoinContext } from './socketHandlers/context.ts';
import { billingOn, withUsageTags } from './usage.ts';

/** Every handler registered on this socket from now on runs tagged with the socket's game and its own gate. A GM seat's
 * too: untagged, its work (a won fight's aftermath) would pass the co-GM AI switches as a full-AI game's. */
export function scopeSocketHandlers(ctx: Pick<JoinContext, 'socket' | 'campaignId'>): void {
  const { socket } = ctx;
  const on = socket.on.bind(socket);
  socket.on = ((event: string, handler: (...args: unknown[]) => unknown) => on(event as never, ((...args: unknown[]) => {
    const gate = { blocked: false, onBlocked: () => socket.emit('credits:exhausted', { event }) };
    return withUsageTags({ campaign: ctx.campaignId, gate }, () => handler(...args));
  }) as never)) as typeof socket.on;
}

/** routes/campaigns.ts paths under /api/campaigns/ that make a game rather than name one: there's no owner yet, so
 * the signed-in account pays. */
const CREATING = new Set(['concepts', 'generate', 'from-module', 'from-adventure']);

const OUT = { error: 'Out of AI balance', code: OUT_OF_CREDITS };

/** Express middleware for routes under /api/campaigns/:id. */
export async function scopeCampaignRequest(req: Request, res: Response, next: NextFunction): Promise<void> {
  const id = String(req.params.id ?? '');
  const gate = { blocked: false };
  // The route may catch the refusal and answer with its own error: answered while refused, it says 402 instead.
  const json = res.json.bind(res);
  res.json = body => (gate.blocked && !res.headersSent ? json.call(res.status(402), OUT) : json(body));
  if (!CREATING.has(id)) return withUsageTags({ campaign: id, gate }, next);

  const user = await signedInUser(req);
  const payer = typeof user === 'string' && user !== 'expired' ? user : undefined;
  // Making a game starts its generation in the background, after this answers: refuse up front with no credits,
  // rather than leave a game that fails to generate.
  if (billingOn() && req.method === 'POST' && (!payer || !(await canSpend(payer)))) {
    res.status(402).json(OUT);
    return;
  }
  withUsageTags({ ...(payer ? { payer } : {}), gate }, next);
}
