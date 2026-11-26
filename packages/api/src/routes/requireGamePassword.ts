import type { NextFunction, Request, Response } from 'express';
import { gamePasswordMatches } from '@/characterAuth.ts';
import { getWorldMeta } from '@/storage.ts';
import { getAdminPassword } from '@/routes/admin.ts';

/**
 * Only people who know the game password: settings, deleting the game, its jukebox, and creation's paid AI helpers.
 * The password comes in the `x-game-password` header (or creation's `gamePassword` body field); a game without one is
 * open, and the admin password always passes.
 */
export async function requireGamePassword<P extends { id: string }>(req: Request<P>, res: Response, next: NextFunction): Promise<void> {
  const given = req.headers['x-game-password'] ?? (req.body as { gamePassword?: unknown } | undefined)?.gamePassword;
  if (gamePasswordMatches(await getWorldMeta(String(req.params.id ?? '')), given)) { next(); return; }
  if (req.headers['x-admin-password'] === await getAdminPassword()) { next(); return; }
  res.status(401).json({ error: 'Wrong game password' });
}
