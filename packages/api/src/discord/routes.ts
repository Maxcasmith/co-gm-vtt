import { Router, type NextFunction, type Request, type Response } from 'express';
import { DISCORD_GM, GM_SENDER, type DiscordMapping, type DiscordSeat, type VoiceLine } from 'shared';
import { isLoopback, sessionControl } from '@/gameOwner.ts';
import { gmSeat } from '@/coGm/owner.ts';
import { listCharacters } from '@/storage.ts';
import { activeSessions } from '@/state.ts';
import { logError } from '@/logger.ts';
import { BOT_KEY_HEADER, botKeyMatches, isLinked, issueBotKey, readMapping, writeMapping } from './link.ts';
import { SESSION_ID, endOf, isRecorded, lastPart, listSessions, markEnded, markStarted, missingParts, savePart } from './voiceStore.ts';
import { aggregate, cleanup, onEndMark, triage } from './voicePipeline.ts';

// The Discord bot's routes (docs/CO-GM.md "Discord bot"). The owner links a bot; the bot, which runs on the owner's
// own machine, then proves itself with its key alone.

export const discordRouter = Router();

const cidOf = (req: Request) => String(req.params.id ?? '');

/** The game's owner: whoever may start its sessions, or a co-GM game's GM seat. */
async function ownerOnly(req: Request, res: Response, next: NextFunction): Promise<void> {
  const cid = cidOf(req);
  const [control, seat] = await Promise.all([sessionControl(req, cid), gmSeat(cid, req)]);
  if (control === 'owner' || seat === 'ok') { next(); return; }
  if (control === 'expired' || seat === 'expired') { res.status(401).json({ error: 'Token expired or invalid', code: 'TOKEN_EXPIRED' }); return; }
  res.status(403).json({ error: "Only the game's owner can link a Discord bot" });
}

async function botOnly(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (await botKeyMatches(cidOf(req), req.headers[BOT_KEY_HEADER])) { next(); return; }
  res.status(401).json({ error: 'Unknown bot key' });
}

async function seatsOf(cid: string): Promise<DiscordSeat[]> {
  const heroes = await listCharacters(cid);
  return [{ id: DISCORD_GM, name: GM_SENDER }, ...heroes.map(c => ({ id: c.id, name: c.name }))];
}

discordRouter.get('/:id/discord', ownerOnly, async (req, res) => {
  res.json({ linked: await isLinked(cidOf(req)) });
});

discordRouter.post('/:id/discord/key', ownerOnly, async (req, res) => {
  res.json({ key: await issueBotKey(cidOf(req)) });
});

discordRouter.get('/:id/discord/roster', botOnly, async (req, res) => {
  res.json(await seatsOf(cidOf(req)));
});

discordRouter.get('/:id/discord/mapping', botOnly, async (req, res) => {
  res.json(await readMapping(cidOf(req)));
});

discordRouter.put('/:id/discord/mapping', botOnly, async (req, res) => {
  const cid = cidOf(req);
  const body = req.body as Partial<DiscordMapping>;
  const speakers = body?.speakers;
  const seats = new Set((await seatsOf(cid)).map(s => s.id));
  if (!speakers || typeof speakers !== 'object' || !Object.values(speakers).every(v => typeof v === 'string' && seats.has(v))) {
    res.status(400).json({ error: 'Each speaker must be the GM or one of the game\'s heroes' });
    return;
  }
  const mapping: DiscordMapping = { ...(typeof body.channelId === 'string' ? { channelId: body.channelId } : {}), speakers };
  await writeMapping(cid, mapping);
  res.json(mapping);
});

discordRouter.get('/:id/discord/session', botOnly, (req, res) => {
  const sessionId = activeSessions.get(cidOf(req));
  res.json(sessionId ? { active: true, sessionId } : { active: false });
});

// The bot's recording of a session (voiceStore.ts): a start mark while the session runs, a part every 10 minutes it has
// words for, and its END OF SCRIPT mark once the session has ended and every part is sent.

const sessionOf = (req: Request, res: Response): string | null => {
  const sessionId = String(req.params.session ?? '');
  if (SESSION_ID.test(sessionId)) return sessionId;
  res.status(400).json({ error: 'Not a session id' });
  return null;
};

discordRouter.post('/:id/discord/voice/:session/start', botOnly, async (req, res) => {
  const cid = cidOf(req);
  const sessionId = sessionOf(req, res);
  if (!sessionId) return;
  if (activeSessions.get(cid) !== sessionId) { res.status(409).json({ error: 'That session is not running' }); return; }
  await markStarted(cid, sessionId);
  // A bot restarted mid-session numbers its next part after the ones already in.
  res.json({ ok: true, parts: await lastPart(cid, sessionId) });
});

// A part is 10 minutes of talk; generous.
const MAX_LINES = 5_000;
const MAX_TEXT = 2_000;
const MAX_PART = 10_000;

discordRouter.post('/:id/discord/voice/:session/part/:n', botOnly, async (req, res) => {
  const cid = cidOf(req);
  const sessionId = sessionOf(req, res);
  if (!sessionId) return;
  const n = Number(req.params.n);
  const lines = (req.body as { lines?: unknown })?.lines;
  const ok = (l: unknown): l is VoiceLine => !!l && typeof l === 'object'
    && typeof (l as VoiceLine).who === 'string' && typeof (l as VoiceLine).text === 'string' && (l as VoiceLine).text.length <= MAX_TEXT
    && Number.isFinite((l as VoiceLine).at);
  if (!Number.isInteger(n) || n < 1 || n > MAX_PART || !Array.isArray(lines) || lines.length > MAX_LINES || !lines.every(ok)) {
    res.status(400).json({ error: 'A part is its number and its lines: who, text, at' });
    return;
  }
  if (!(await isRecorded(cid, sessionId)) || await endOf(cid, sessionId)) { res.status(409).json({ error: 'That session is not being recorded' }); return; }
  // Only lines under a seat in this game: the GM, or a hero by name.
  const names = new Set((await seatsOf(cid)).map(s => s.name));
  await savePart(cid, sessionId, n, lines.filter(l => names.has(l.who)).map(({ who, text, at }) => ({ who, text, at })));
  res.json({ ok: true });
});

discordRouter.post('/:id/discord/voice/:session/end', botOnly, async (req, res) => {
  const cid = cidOf(req);
  const sessionId = sessionOf(req, res);
  if (!sessionId) return;
  const parts = (req.body as { parts?: unknown })?.parts;
  if (!Number.isInteger(parts) || (parts as number) < 0 || (parts as number) > MAX_PART) { res.status(400).json({ error: 'END says how many parts there were' }); return; }
  if (activeSessions.get(cid) === sessionId) { res.status(409).json({ error: 'That session is still running' }); return; }
  if (!(await isRecorded(cid, sessionId))) { res.status(409).json({ error: 'That session is not being recorded' }); return; }
  const missing = await missingParts(cid, sessionId, parts as number);
  if (missing.length) { res.status(409).json({ error: `Parts not in yet: ${missing.join(', ')}` }); return; }
  await markEnded(cid, sessionId, parts as number);
  res.json({ ok: true });
  void onEndMark(cid, sessionId).catch(err => logError('discord/routes:end', err));
});

// Development only, on this machine: each step after a recorded session's end, run by hand (voiceDev.ts).
function devOnly(req: Request, res: Response, next: NextFunction): void {
  if (process.env.NODE_ENV === 'development' && isLoopback(req.socket.remoteAddress)) { next(); return; }
  res.status(404).json({ error: 'Not found' });
}

discordRouter.get('/:id/discord/dev/voice', devOnly, async (req, res) => {
  res.json(await listSessions(cidOf(req)));
});

const STEPS = { aggregate, triage, cleanup } as const;

discordRouter.post('/:id/discord/dev/voice/:session/:step', devOnly, async (req, res) => {
  const cid = cidOf(req);
  const sessionId = sessionOf(req, res);
  if (!sessionId) return;
  const name = String(req.params.step);
  const step = Object.hasOwn(STEPS, name) ? STEPS[name as keyof typeof STEPS] : null;
  if (!step) { res.status(404).json({ error: 'Steps: aggregate, triage, cleanup' }); return; }
  if (!(await isRecorded(cid, sessionId))) { res.status(404).json({ error: 'No recording of that session' }); return; }
  try {
    res.json({ ok: true, result: (await step(cid, sessionId)) ?? null });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
});
