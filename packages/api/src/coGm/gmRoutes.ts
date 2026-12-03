import { Router } from 'express';
import { PICKABLE_ROLES } from 'shared';
import { gmSeat } from './owner.ts';
import { creatureOptions } from './fight.ts';
import { giveableItems } from './table.ts';
import { logError } from '../logger.ts';

/** What only a co-GM game's GM may read (docs/CO-GM.md). Mounted under /api/campaigns, after scopeCampaignRequest. */
export const gmRouter = Router();

gmRouter.get('/:id/gm/creatures', async (req, res) => {
  const cid = req.params.id ?? '';
  const seat = await gmSeat(cid, req);
  if (seat === 'expired') { res.status(401).json({ error: 'Token expired or invalid', code: 'TOKEN_EXPIRED' }); return; }
  if (seat !== 'ok') { res.status(403).json({ error: 'Only this game\'s GM can see its bestiary' }); return; }
  try {
    res.json({ templates: await creatureOptions(cid), roles: [...PICKABLE_ROLES] });
  } catch (err) {
    logError('coGm/gmRoutes:creatures', err);
    res.status(500).json({ error: 'Could not read the bestiary' });
  }
});

gmRouter.get('/:id/gm/items', async (req, res) => {
  const seat = await gmSeat(req.params.id ?? '', req);
  if (seat === 'expired') { res.status(401).json({ error: 'Token expired or invalid', code: 'TOKEN_EXPIRED' }); return; }
  if (seat !== 'ok') { res.status(403).json({ error: "Only this game's GM can hand out items" }); return; }
  res.json(giveableItems());
});
