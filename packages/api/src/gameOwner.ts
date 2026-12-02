import type { NextFunction, Request, Response } from 'express';
import { Container } from '@/presentation/containers';
import { accessTokenFrom } from '@/presentation/middleware/AuthMiddleware/AuthMiddleware.ts';
import { getWorldMeta, updateWorldMeta } from '@/storage.ts';

// Who may start and end a game's sessions. SaaS: the account that created the game (WorldMeta.ownerUserId),
// proven by the login cookie the web site set. Desktop has no browser login, so there it's a browser on the
// machine running the API (the host); LAN players never are.

export type SessionControl = 'owner' | 'not-owner' | 'expired';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
export const isLoopback = (address: string | undefined): boolean => !!address && LOOPBACK.has(address);

/** The signed-in account behind a request: its id, null with no login, 'expired' when the access token no longer verifies. */
export async function signedInUser(req: Request): Promise<string | null | 'expired'> {
  const token = accessTokenFrom(req);
  if (!token) return null;
  try {
    return (await Container.auth.authService.verifyAccessToken(token)).sub;
  } catch {
    return 'expired';
  }
}

export async function sessionControl(req: Request, cid: string): Promise<SessionControl> {
  if (process.env.DEPLOY_TARGET !== 'saas') return isLoopback(req.socket.remoteAddress) ? 'owner' : 'not-owner';
  const meta = await getWorldMeta(cid);
  if (!meta) return 'not-owner';
  // Made before games recorded their creator: nobody can prove ownership, so it stays open to every player.
  if (!meta.ownerUserId) return 'owner';
  const user = await signedInUser(req);
  if (user === 'expired') return 'expired';
  return user === meta.ownerUserId ? 'owner' : 'not-owner';
}

/** Route guard for session start/end. 401 TOKEN_EXPIRED tells the client to refresh its login and retry. */
export async function requireSessionOwner(req: Request, res: Response, next: NextFunction): Promise<void> {
  const control = await sessionControl(req, String(req.params.id ?? ''));
  if (control === 'owner') { next(); return; }
  if (control === 'expired') { res.status(401).json({ error: 'Token expired or invalid', code: 'TOKEN_EXPIRED' }); return; }
  res.status(403).json({ error: 'Only the game\'s owner can start or end a session' });
}

/** Stamps a newly created game with the signed-in account that made it — or clears one copied in from a saved adventure. */
export async function claimGame(slug: string, req: Request): Promise<void> {
  const user = await signedInUser(req);
  await updateWorldMeta(slug, meta => {
    if (user && user !== 'expired') meta.ownerUserId = user;
    else delete meta.ownerUserId;
  });
}
