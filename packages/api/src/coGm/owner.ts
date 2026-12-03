import type { Request } from 'express';
import { isLoopback, signedInUser } from '../gameOwner.ts';
import { getWorldMeta } from '../storage.ts';

export type GmCaller = { ok: true; userId?: string } | { ok: false; status: number; body: { error: string; code?: string } };

/** Who may make (and later GM) a co-GM game. SaaS: a signed-in account, which becomes its owner. Desktop: the host
 * machine — the same rule as starting a session (gameOwner.ts), so the GM is always someone who can run the table. */
export async function gmCaller(req: Request): Promise<GmCaller> {
  if (process.env.DEPLOY_TARGET !== 'saas') {
    return isLoopback(req.socket.remoteAddress)
      ? { ok: true }
      : { ok: false, status: 403, body: { error: 'A co-GM game is made on the machine running the game: its GM plays from there.' } };
  }
  const user = await signedInUser(req);
  if (user === 'expired') return { ok: false, status: 401, body: { error: 'Token expired or invalid', code: 'TOKEN_EXPIRED' } };
  if (!user) return { ok: false, status: 401, body: { error: 'Sign in to run a game as its GM.' } };
  return { ok: true, userId: user };
}

export type Seat = 'ok' | 'refused' | 'expired';

/** Whether this request (an HTTP call, or a socket's handshake request) sits in `cid`'s GM seat: a co-GM game's
 * owning account on SaaS, the host machine on desktop. 'expired': the SaaS login needs a refresh first. */
export async function gmSeat(cid: string, req: Request): Promise<Seat> {
  const meta = await getWorldMeta(cid);
  if (meta?.mode !== 'co-gm') return 'refused';
  if (process.env.DEPLOY_TARGET !== 'saas') return isLoopback(req.socket.remoteAddress) ? 'ok' : 'refused';
  if (!meta.ownerUserId) return 'refused';
  const user = await signedInUser(req);
  if (user === 'expired') return 'expired';
  return user === meta.ownerUserId ? 'ok' : 'refused';
}
