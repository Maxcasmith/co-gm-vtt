import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { listCharacters } from '../storage.ts';
import { publicCharacter } from '../characterAuth.ts';
import { logError } from '../logger.ts';
import { ROSTER_ID, createBossSession, createSession, deleteSession, ensureRoster, isTestBattle, removeFromRoster } from '../testBattle/session.ts';
import { QUICK_PARTY, addQuickCharacters } from '../testBattle/quickParty.ts';
import { startTestFight } from '../testBattle/fight.ts';
import type { TestBattleTeam } from 'shared';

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

// The boss test: Gia, very hard to kill, against Castle Black's Count (testBattle/session.ts createBossSession).
testBattleRouter.post('/boss-session', async (_req, res) => {
  try { res.json(await createBossSession()); } catch (err) { fail(res, 'boss-session', err); }
});

testBattleRouter.delete('/session/:id', async (req, res) => {
  try { await deleteSession(req.params.id ?? ''); res.json({ ok: true }); } catch (err) { fail(res, 'delete', err); }
});

testBattleRouter.post('/session/:id/fight', async (req, res) => {
  const cid = req.params.id ?? '';
  const { teams } = req.body as { teams?: TestBattleTeam[] };
  if (!(await isTestBattle(cid)) || !Array.isArray(teams)) { res.status(400).json({ error: 'Not a test battle' }); return; }
  try { await startTestFight(cid, teams); res.json({ ok: true }); } catch (err) { fail(res, 'fight', err); }
});
