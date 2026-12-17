import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { AI_GROUPS, AI_GROUPS_OFF, isAiArea, type AiGroup } from 'shared';
import { emptyManifest, writeManifest, writeWorldMeta } from '../storage.ts';
import { logError } from '../logger.ts';
import { gmCaller } from './owner.ts';

/** POST /api/campaigns/co-gm — an empty world for a human GM: no prompts, no generation, no model call
 * (docs/CO-GM.md). `ai` picks the starting switches; anything not a known group set to true stays off. `aiOff`: the areas
 * inside them to start off; anything unknown is dropped. */
export function createCoGmGame(slugify: (name: string) => string, uniqueSlug: (base: string) => Promise<string>) {
  return async (req: Request, res: Response): Promise<void> => {
    const { name, ai, aiOff } = (req.body ?? {}) as { name?: unknown; ai?: Record<string, unknown>; aiOff?: unknown };
    const title = typeof name === 'string' ? name.trim() : '';
    const base = slugify(title);
    if (!title || !base) { res.status(400).json({ error: 'A name is required' }); return; }

    const caller = await gmCaller(req);
    if (!caller.ok) { res.status(caller.status).json(caller.body); return; }

    const switches = { ...AI_GROUPS_OFF };
    for (const g of AI_GROUPS) if (ai?.[g] === true) switches[g as AiGroup] = true;
    const areasOff = Array.isArray(aiOff) ? [...new Set(aiOff.filter(isAiArea))] : [];

    try {
      const slug = await uniqueSlug(base);
      await writeWorldMeta(slug, {
        id: randomUUID(), name: title, campaignDir: slug, type: 'campaign',
        mode: 'co-gm', gm: { ai: switches, ...(areasOff.length ? { aiOff: areasOff } : {}), vdmTagged: false },
        ...(caller.userId ? { ownerUserId: caller.userId } : {}),
      });
      await writeManifest(slug, emptyManifest());
      res.json({ id: slug, name: title });
    } catch (err) {
      logError('coGm/createRoute', err);
      res.status(500).json({ error: 'Could not create the game' });
    }
  };
}
