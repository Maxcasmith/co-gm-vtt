import { randomUUID } from 'node:crypto';
import type { Response, Router } from 'express';
import { gmOnly } from './owner.ts';
import { checkDraft, partyGroupsFor, priceDraft } from './bossPrice.ts';
import { writeBossPart } from './bossAi.ts';
import { GmRefusal } from './refusal.ts';
import { deleteGmBoss, listGmBosses, readGmBoss, saveGmBoss } from '../storageBosses.ts';
import { safe } from '../storageArenas.ts';
import { logError } from '../logger.ts';

// The boss builder's HTTP side (docs/CO-GM.md, chunk 2c): Price, and the game's boss library. Nothing here reprices but
// Price: a saved boss is the draft exactly as the GM last priced and edited it.

const NOT_GM = "Only this game's GM can build bosses";

function failed(res: Response, what: string, err: unknown): void {
  if (err instanceof GmRefusal) { res.status(400).json({ error: err.message }); return; }
  logError(`coGm/bossRoutes:${what}`, err);
  res.status(500).json({ error: "That didn't work — see the API log." });
}

export function registerBossRoutes(router: Router): void {
  router.get('/:id/gm/bosses', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    res.json(await listGmBosses(cid));
  });

  /** The current groups, for Price's party dropdown. Before /:bossId, which would take "parties" for an id. */
  router.get('/:id/gm/bosses/parties', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    res.json(await partyGroupsFor(cid));
  });

  router.get('/:id/gm/bosses/:bossId', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    const draft = await readGmBoss(cid, req.params.bossId ?? '');
    if (!draft) { res.status(404).json({ error: 'No such boss' }); return; }
    res.json(draft);
  });

  router.post('/:id/gm/bosses/price', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { res.json(await priceDraft(cid, (req.body ?? {}).draft)); } catch (err) { failed(res, 'price', err); }
  });

  /** One part of the draft's boss written by the AI (Dungeons): the draft's boss back with it, unsaved and unpriced. */
  router.post('/:id/gm/bosses/ai', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { res.json({ boss: await writeBossPart(cid, req.body ?? {}) }); } catch (err) { failed(res, 'ai', err); }
  });

  /** Saves the draft as sent; a boss with no id yet gets one. */
  router.post('/:id/gm/bosses', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try {
      const draft = checkDraft((req.body ?? {}).draft);
      const id = draft.boss.id || randomUUID();
      if (!safe(id)) throw new GmRefusal('That boss id is not allowed');
      await saveGmBoss(cid, { ...draft, boss: { ...draft.boss, id, isBoss: true } });
      res.json({ id });
    } catch (err) { failed(res, 'save', err); }
  });

  router.delete('/:id/gm/bosses/:bossId', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    await deleteGmBoss(cid, req.params.bossId ?? '');
    res.json({ ok: true });
  });
}
