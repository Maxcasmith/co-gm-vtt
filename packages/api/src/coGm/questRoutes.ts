import type { Response, Router } from 'express';
import { gmOnly } from './owner.ts';
import { GmRefusal } from './refusal.ts';
import { deleteGmQuestline, listGmQuestlines, resolveGmQuestline, saveGmQuestline } from './questEdit.ts';
import { writeGmQuest } from './questAi.ts';
import { logError } from '../logger.ts';

// The quest editor's HTTP side (docs/CO-GM.md, Quests). Only the GM.

const NOT_GM = "Only this game's GM can write quests";

function failed(res: Response, what: string, err: unknown): void {
  if (err instanceof GmRefusal) { res.status(400).json({ error: err.message }); return; }
  logError(`coGm/questRoutes:${what}`, err);
  res.status(500).json({ error: "That didn't work — see the API log." });
}

export function registerQuestRoutes(router: Router): void {
  router.get('/:id/gm/questlines', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    res.json(await listGmQuestlines(cid));
  });

  /** Saves a questline and its quests as sent; one with no id yet gets one. */
  router.post('/:id/gm/questlines', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { res.json(await saveGmQuestline(cid, req.body ?? {})); } catch (err) { failed(res, 'save', err); }
  });

  /** A draft from the GM's idea (World Building on); nothing is saved. Before the :lineId routes. */
  router.post('/:id/gm/questlines/ai', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { res.json(await writeGmQuest(cid, req.body ?? {})); } catch (err) { failed(res, 'ai', err); }
  });

  /** Hands it in and pays its coin, once. */
  router.post('/:id/gm/questlines/:lineId/resolve', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { res.json(await resolveGmQuestline(cid, req.params.lineId ?? '')); } catch (err) { failed(res, 'resolve', err); }
  });

  router.delete('/:id/gm/questlines/:lineId', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { await deleteGmQuestline(cid, req.params.lineId ?? ''); res.json({ ok: true }); } catch (err) { failed(res, 'delete', err); }
  });
}
