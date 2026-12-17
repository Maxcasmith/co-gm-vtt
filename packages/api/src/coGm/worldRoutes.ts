import type { Response, Router } from 'express';
import { gmOnly } from './owner.ts';
import { GmRefusal } from './refusal.ts';
import { deleteWorld, listWorld, readLore, readWorld, saveWorld, worldKind, writeLore } from './worldEntities.ts';
import { logError } from '../logger.ts';
import { readCodex } from './codex.ts';
import { writeWorldPart } from './worldAi.ts';
import { gmTown } from './townEdit.ts';
import { facesFor } from '../npcPortrait.ts';
import { isFaceGender, readFaceMap } from '../npcFaces.ts';
import { premiseFor } from './townPremise.ts';
import { listSettlements, saveSettlement } from './settlements.ts';
import { editFolders, listTree } from './gmFolders.ts';
import { syncNpc } from './npcTokens.ts';

// The world editors' HTTP side (docs/CO-GM.md, chunk 3): people, places and factions as entity files, and world.md's
// lore sections. Only the GM.

const NOT_GM = "Only this game's GM can edit the world";

function failed(res: Response, what: string, err: unknown): void {
  if (err instanceof GmRefusal) { res.status(400).json({ error: err.message }); return; }
  logError(`coGm/worldRoutes:${what}`, err);
  res.status(500).json({ error: "That didn't work — see the API log." });
}

export function registerWorldRoutes(router: Router): void {
  /** Who knows each codex entry (codex.json), for the reveal radial. */
  router.get('/:id/gm/codex', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    res.json(await readCodex(cid));
  });

  /** The GM's folder tree (Folders): every item and the folder it shows in; and one change to the folders. */
  router.get('/:id/gm/tree', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { res.json(await listTree(cid)); } catch (err) { failed(res, 'tree', err); }
  });
  router.post('/:id/gm/tree', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { res.json(await editFolders(cid, req.body)); } catch (err) { failed(res, 'tree', err); }
  });

  // Before /:kind, which would take "lore" for a kind.
  router.get('/:id/gm/world/lore', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    res.json(await readLore(cid));
  });

  router.put('/:id/gm/world/lore', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { await writeLore(cid, req.body?.section, req.body?.text); res.json({ ok: true }); } catch (err) { failed(res, 'lore', err); }
  });

  /** One AI helper (World Building): forms back for the GM to change and save. Before /:kind, which would take "ai". */
  /** The face sets' faces for a person's race and gender (both when unknown): the NPC form's Pick a Face. */
  router.get('/:id/gm/faces', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    const race = typeof req.query.race === 'string' ? req.query.race.slice(0, 120) : '';
    const g = typeof req.query.gender === 'string' ? req.query.gender.charAt(0).toUpperCase() + req.query.gender.slice(1).toLowerCase() : '';
    try { res.json(facesFor(await readFaceMap(), race, isFaceGender(g) ? g : undefined)); } catch (err) { failed(res, 'faces', err); }
  });

  router.post('/:id/gm/world/ai', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { res.json(await writeWorldPart(cid, req.body ?? {})); } catch (err) { failed(res, 'ai', err); }
  });

  /** The settlements (Settlements tab): each place with a town map, or pinned as one; and a settlement saved — a new one
   * with its blank town map, off the world map. */
  router.get('/:id/gm/settlements', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    res.json(await listSettlements(cid));
  });
  router.post('/:id/gm/settlements', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { res.json({ slug: await saveSettlement(cid, req.body ?? {}) }); } catch (err) { failed(res, 'settlement', err); }
  });

  /** A building's premise (chunk 4b), try `n` — the GM rolls again with the next n, and accepts with a town op. */
  router.post('/:id/gm/town/:slug/premise', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try {
      const town = await gmTown(cid, req.params.slug ?? '');
      const { building, n } = req.body ?? {};
      if (!Number.isInteger(building) || !town.buildings[building]) throw new GmRefusal('No such building');
      if (!Number.isInteger(n) || n < 0) throw new GmRefusal("That isn't a premise");
      res.json(premiseFor(town, building, n));
    } catch (err) { failed(res, 'premise', err); }
  });

  router.get('/:id/gm/world/:kind', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { res.json(await listWorld(cid, worldKind(req.params.kind))); } catch (err) { failed(res, 'list', err); }
  });

  router.get('/:id/gm/world/:kind/:slug', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try {
      const got = await readWorld(cid, worldKind(req.params.kind), req.params.slug ?? '');
      if (!got) { res.status(404).json({ error: 'No such entry' }); return; }
      res.json(got);
    } catch (err) { failed(res, 'read', err); }
  });

  /** A new entry, or over `slug`: its slug back. */
  router.post('/:id/gm/world/:kind', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try {
      const kind = worldKind(req.params.kind), slug = await saveWorld(cid, kind, req.body ?? {});
      if (kind === 'npc') await syncNpc(cid, slug);
      res.json({ slug });
    } catch (err) { failed(res, 'save', err); }
  });

  router.delete('/:id/gm/world/:kind/:slug', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try {
      const kind = worldKind(req.params.kind), slug = req.params.slug ?? '';
      await deleteWorld(cid, kind, slug);
      if (kind === 'npc') await syncNpc(cid, slug);
      res.json({ ok: true });
    } catch (err) { failed(res, 'delete', err); }
  });
}
