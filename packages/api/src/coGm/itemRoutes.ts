import { randomUUID } from 'node:crypto';
import type { Router } from 'express';
import { readDesign } from 'shared';
import { gmOnly } from './owner.ts';
import { deleteGmMagicItem, listGmMagicItems, readGmMagicItem, saveGmMagicItem } from '../storageGmItems.ts';
import { safe } from '../storageArenas.ts';

// The GM's magic item library over HTTP (docs/CO-GM.md, chunk 3b). A design is cleaned by the players' own reader
// (shared readDesign), so it builds and plays the same; only the price and the point cap are left out.

const NOT_GM = "Only this game's GM can make magic items";

export function registerItemRoutes(router: Router): void {
  router.get('/:id/gm/magic-items', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    res.json(await listGmMagicItems(cid));
  });

  router.get('/:id/gm/magic-items/:itemId', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    const item = await readGmMagicItem(cid, req.params.itemId ?? '');
    if (!item) { res.status(404).json({ error: 'No such magic item' }); return; }
    res.json(item);
  });

  /** Saves the design (over `id` when given); its id back. */
  router.post('/:id/gm/magic-items', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    const design = readDesign(req.body?.design);
    if (!design) { res.status(400).json({ error: 'That design has nothing to make' }); return; }
    const id = typeof req.body?.id === 'string' && req.body.id ? req.body.id : randomUUID();
    if (!safe(id)) { res.status(400).json({ error: 'That item id is not allowed' }); return; }
    await saveGmMagicItem(cid, { id, design });
    res.json({ id });
  });

  router.delete('/:id/gm/magic-items/:itemId', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    await deleteGmMagicItem(cid, req.params.itemId ?? '');
    res.json({ ok: true });
  });
}
