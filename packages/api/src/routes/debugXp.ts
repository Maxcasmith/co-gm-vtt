import { Router } from 'express';
import { listCharacters, updateCharacter } from '@/storage.ts';
import { io, playerSocketIds } from '@/state.ts';

/** Dev Tools' XP panel (DevXpPanel): read and set each party member's XP. DEBUG_MODE only. */
export const debugXpRouter = Router();

debugXpRouter.get('/:campaignId', async (req, res) => {
  if (process.env.DEBUG_MODE !== 'true') { res.sendStatus(404); return; }
  const party = await listCharacters(req.params.campaignId);
  res.json(party.map(c => ({ id: c.id, name: c.name, level: c.level ?? 1, xp: c.xp ?? 0 })));
});

debugXpRouter.post('/:campaignId/:characterId/:xp', async (req, res) => {
  if (process.env.DEBUG_MODE !== 'true') { res.sendStatus(404); return; }
  const { campaignId, characterId } = req.params;
  const xp = Number(req.params.xp);
  if (!Number.isSafeInteger(xp) || xp < 0) { res.sendStatus(400); return; }
  // Rested XP moves too, so the "level up only after a Long Rest" house rule doesn't hold the new XP back.
  await updateCharacter(campaignId, characterId, c => ({ ...c, xp, xpAtLastLongRest: xp }));
  const sid = playerSocketIds.get(characterId);
  if (sid) io.to(sid).emit('character:reward:update', { characterId });
  res.sendStatus(204);
});
