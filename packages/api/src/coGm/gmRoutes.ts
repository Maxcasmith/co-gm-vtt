import { Router } from 'express';
import { PICKABLE_ROLES } from 'shared';
import { gmSeat } from './owner.ts';
import { gmLogIn } from './gmLogin.ts';
import { creatureOptions } from './fight.ts';
import { giveableItems } from './table.ts';
import { logError } from '../logger.ts';
import { registerArenaRoutes } from './arenaRoutes.ts';
import { registerBossRoutes } from './bossRoutes.ts';
import { registerEncounterRoutes } from './encounterRoutes.ts';
import { registerWorldRoutes } from './worldRoutes.ts';
import { registerItemRoutes } from './itemRoutes.ts';
import { registerCatalogRoutes } from './catalogRoutes.ts';
import { registerQuestRoutes } from './questRoutes.ts';
import { registerChronicleRoutes } from './chronicleRoutes.ts';

/** What only a co-GM game's GM may read (docs/CO-GM.md). Mounted under /api/campaigns, after scopeCampaignRequest. */
export const gmRouter = Router();
registerArenaRoutes(gmRouter);
registerBossRoutes(gmRouter);
registerEncounterRoutes(gmRouter);
registerWorldRoutes(gmRouter);
registerQuestRoutes(gmRouter);
registerItemRoutes(gmRouter);
registerCatalogRoutes(gmRouter);
registerChronicleRoutes(gmRouter);

/** The GM's lobby login: the owner's account password for a token (gmLogin.ts). Open to anyone, like a hero's. */
gmRouter.post('/:id/gm/login', async (req, res) => {
  try {
    const token = await gmLogIn(req.params.id ?? '', (req.body as { password?: unknown } | undefined)?.password);
    if (!token) { res.status(401).json({ error: 'Wrong password' }); return; }
    res.json({ token });
  } catch (err) {
    logError('coGm/gmRoutes:login', err);
    res.status(500).json({ error: 'Could not log in' });
  }
});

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
