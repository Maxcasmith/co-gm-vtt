import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { getConfig, listCharacters } from '../storage.ts';
import { getFeatureProvider } from '../providers/index.ts';
import { publicCharacter } from '../characterAuth.ts';
import { logError } from '../logger.ts';
import { PREMADE_HEROES, ROSTER_ID, addPremade, createSession, deleteSession, ensureRoster, isTestBattle, removeFromRoster } from '../testBattle/session.ts';
import { deleteBoss, generateBoss, listBosses } from '../testBattle/bosses.ts';
import { QUICK_PARTY, addQuickCharacters } from '../testBattle/quickParty.ts';
import { startTestFight } from '../testBattle/fight.ts';
import type { TestBattleTeam } from 'shared';
import { DENOMINATIONS } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { startShopping } from '@/shops/trade.ts';
import { io, playerSocketIds } from '@/state.ts';

export const testBattleRouter = Router();

// Development only, like the worldgen failure routes (routes/campaigns.ts).
testBattleRouter.use((_req: Request, res: Response, next: NextFunction) => {
  if (process.env.NODE_ENV !== 'development') { res.status(404).end(); return; }
  next();
});

const fail = (res: Response, where: string, err: unknown) => {
  logError(`routes/testBattle:${where}`, err);
  res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
};

// The roster campaign's id — the character journey saves into it through the normal party route.
testBattleRouter.get('/roster', async (_req, res) => {
  try {
    await ensureRoster();
    res.json({ campaignId: ROSTER_ID, party: (await listCharacters(ROSTER_ID)).map(publicCharacter) });
  } catch (err) { fail(res, 'roster', err); }
});

// Ready-made level 1 characters, one per class named (the default four-person party when none are).
testBattleRouter.post('/quick-party', async (req, res) => {
  const { classes } = req.body as { classes?: unknown };
  try {
    await addQuickCharacters(Array.isArray(classes) ? classes.filter((c): c is string => typeof c === 'string') : QUICK_PARTY);
    res.json({ ok: true });
  } catch (err) { fail(res, 'quick-party', err); }
});

testBattleRouter.delete('/roster/:charId', async (req, res) => {
  try { await removeFromRoster(req.params.charId ?? ''); res.json({ ok: true }); } catch (err) { fail(res, 'remove', err); }
});

// A fresh skeleton campaign + a ready login for its first character.
testBattleRouter.post('/session', async (_req, res) => {
  try { res.json(await createSession()); } catch (err) { fail(res, 'session', err); }
});

// What can be picked ready-made: heroes for the party, bosses for the enemy side.
testBattleRouter.get('/premades', async (_req, res) => {
  try { res.json({ heroes: PREMADE_HEROES, bosses: await listBosses() }); } catch (err) { fail(res, 'premades', err); }
});

testBattleRouter.post('/roster/premade', async (req, res) => {
  const { name } = req.body as { name?: unknown };
  try { await addPremade(typeof name === 'string' ? name : ''); res.json({ ok: true }); } catch (err) { fail(res, 'premade', err); }
});

// Generates a boss the way a dungeon does, streamed as NDJSON: {"stage"} lines, then {"boss"} or {"error"}.
testBattleRouter.post('/bosses', async (req, res) => {
  const { idea, partySize, partyLevel } = req.body as { idea?: unknown; partySize?: unknown; partyLevel?: unknown };
  const n = (v: unknown, d: number) => typeof v === 'number' && v >= 1 ? Math.min(20, Math.floor(v)) : d;
  res.setHeader('Content-Type', 'application/x-ndjson');
  const line = (o: object) => res.write(`${JSON.stringify(o)}\n`);
  try {
    line({ boss: await generateBoss(typeof idea === 'string' ? idea : '', n(partySize, 4), n(partyLevel, 1), stage => line({ stage }), () => {}, getFeatureProvider(await getConfig(), 'dungeonGeneration')) });
  } catch (err) {
    logError('routes/testBattle:bosses', err);
    line({ error: err instanceof Error ? err.message : String(err) });
  }
  res.end();
});

testBattleRouter.delete('/bosses/:id', async (req, res) => {
  try { await deleteBoss(req.params.id ?? ''); res.json({ ok: true }); } catch (err) { fail(res, 'delete-boss', err); }
});

testBattleRouter.delete('/session/:id', async (req, res) => {
  try { await deleteSession(req.params.id ?? ''); res.json({ ok: true }); } catch (err) { fail(res, 'delete', err); }
});

// The stage's Shop button: the hero gets 9999 of every coin and the test shop (every trade, every line) opens for them.
testBattleRouter.post('/session/:id/shop', async (req, res) => {
  const cid = req.params.id ?? '';
  const { characterId } = req.body as { characterId?: unknown };
  if (!(await isTestBattle(cid)) || typeof characterId !== 'string') { res.status(400).json({ error: 'Not a test battle' }); return; }
  try {
    await updateCharacter(cid, characterId, c => ({ ...c, ...Object.fromEntries(DENOMINATIONS.map(d => [d, 9999])) }));
    const sid = playerSocketIds.get(characterId);
    if (sid) io.to(sid).emit('character:reward:update', { characterId }); // the sheet's purse catches up
    const char = await getCharacter(cid, characterId);
    if (!char || !(await startShopping(cid, char, 'the shopkeeper'))) { res.status(404).json({ error: 'No such hero' }); return; }
    res.json({ ok: true });
  } catch (err) { fail(res, 'shop', err); }
});

testBattleRouter.post('/session/:id/fight', async (req, res) => {
  const cid = req.params.id ?? '';
  const { teams, bossId } = req.body as { teams?: TestBattleTeam[]; bossId?: unknown };
  if (!(await isTestBattle(cid)) || !Array.isArray(teams)) { res.status(400).json({ error: 'Not a test battle' }); return; }
  try { await startTestFight(cid, teams, typeof bossId === 'string' && bossId ? bossId : undefined); res.json({ ok: true }); } catch (err) { fail(res, 'fight', err); }
});
