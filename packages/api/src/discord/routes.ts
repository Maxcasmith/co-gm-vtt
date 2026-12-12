import { Router, type NextFunction, type Request, type Response } from 'express';
import { DISCORD_GM, GM_SENDER, type DiscordMapping, type DiscordSeat, type VoiceLine } from 'shared';
import { sessionControl } from '../gameOwner.ts';
import { gmSeat } from '../coGm/owner.ts';
import { listCharacters } from '../storage.ts';
import { activeSessions } from '../state.ts';
import { BOT_KEY_HEADER, botKeyMatches, isLinked, issueBotKey, readMapping, writeMapping } from './link.ts';
import { deliverTranscript, markRecording } from './voiceWait.ts';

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

discordRouter.post('/:id/discord/recording', botOnly, (req, res) => {
  const cid = cidOf(req);
  const sessionId = (req.body as { sessionId?: unknown })?.sessionId;
  if (typeof sessionId !== 'string' || activeSessions.get(cid) !== sessionId) { res.status(409).json({ error: 'That session is not running' }); return; }
  markRecording(cid, sessionId);
  res.json({ ok: true });
});

// A whole session's talk, generous: a 4-hour session is a few thousand lines.
const MAX_LINES = 20_000;
const MAX_TEXT = 2_000;

discordRouter.post('/:id/discord/transcript', botOnly, async (req, res) => {
  const cid = cidOf(req);
  const { sessionId, lines } = (req.body ?? {}) as { sessionId?: unknown; lines?: unknown };
  const ok = (l: unknown): l is VoiceLine => !!l && typeof l === 'object'
    && typeof (l as VoiceLine).who === 'string' && typeof (l as VoiceLine).text === 'string' && (l as VoiceLine).text.length <= MAX_TEXT
    && Number.isFinite((l as VoiceLine).at);
  if (typeof sessionId !== 'string' || !Array.isArray(lines) || lines.length > MAX_LINES || !lines.every(ok)) {
    res.status(400).json({ error: 'A transcript is a session id and its lines: who, text, at' });
    return;
  }
  // Only lines under a seat in this game: the GM, or a hero by name.
  const names = new Set((await seatsOf(cid)).map(s => s.name));
  const kept = lines.filter(l => names.has(l.who)).map(({ who, text, at }) => ({ who, text, at }));
  if (!deliverTranscript(cid, sessionId, kept)) { res.status(409).json({ error: 'No session is waiting for this transcript' }); return; }
  res.json({ ok: true });
});
