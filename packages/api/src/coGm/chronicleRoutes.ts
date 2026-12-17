import type { Router } from 'express';
import { CHRONICLE_KINDS, type ChronicleKind } from 'shared';
import { gmOnly } from './owner.ts';
import { chronicleIndex, chroniclePage } from './chronicle.ts';
import { logError } from '@/logger.ts';

// The Chronicle's HTTP side (docs/CO-GM.md "Records and the Chronicle"): every page and the graph, and one page. Only the GM — DM notes
// and secrets are in it; what players know stays in their codex.

const NOT_GM = "Only this game's GM can read its chronicle";

export function registerChronicleRoutes(router: Router): void {
  router.get('/:id/gm/chronicle', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    try { res.json(await chronicleIndex(cid)); } catch (err) {
      logError('coGm/chronicleRoutes:index', err);
      res.status(500).json({ error: 'Could not read the chronicle' });
    }
  });

  router.get('/:id/gm/chronicle/:kind/:entry', async (req, res) => {
    const cid = req.params.id ?? '';
    if (!(await gmOnly(cid, req, res, NOT_GM))) return;
    const kind = String(req.params.kind);
    if (!(CHRONICLE_KINDS as readonly string[]).includes(kind)) { res.status(404).json({ error: 'No such page' }); return; }
    try {
      const page = await chroniclePage(cid, kind as ChronicleKind, String(req.params.entry));
      if (!page) { res.status(404).json({ error: 'No such page' }); return; }
      res.json(page);
    } catch (err) {
      logError('coGm/chronicleRoutes:page', err);
      res.status(500).json({ error: 'Could not read that page' });
    }
  });
}
