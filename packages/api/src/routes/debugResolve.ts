import { Router } from 'express';
import { RESOLVE_MAX } from 'shared';
import { listCharacters } from '@/storage.ts';
import { resolveTally, toggleResolve } from '@/combat/runtime/resolve.ts';

/** Dev Tools' Resolve panel (DevResolvePanel): each party member's hidden meter and where it came from. DEBUG_MODE only — players never see the number. */
export const debugResolveRouter = Router();

debugResolveRouter.get('/:campaignId', async (req, res) => {
  if (process.env.DEBUG_MODE !== 'true') { res.sendStatus(404); return; }
  const cid = req.params.campaignId;
  const party = await listCharacters(cid);
  res.json({ max: RESOLVE_MAX, party: party.map(c => ({ id: c.id, name: c.name, resolve: c.resolve ?? 0, tally: resolveTally(cid, c.id) })) });
});

debugResolveRouter.post('/:campaignId/:characterId/toggle', async (req, res) => {
  if (process.env.DEBUG_MODE !== 'true') { res.sendStatus(404); return; }
  await toggleResolve(req.params.campaignId, req.params.characterId);
  res.sendStatus(204);
});
