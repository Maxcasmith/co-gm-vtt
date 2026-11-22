// Autoplay (docs/AUTOPLAY-PLAN.md, phases 2–3): a bot plays a throwaway copy of a saved adventure against the real game,
// in this process, on the local model only — then the session is audited (audit.ts detectors + judge.ts) and a report
// written. From packages/api:
//   npx tsx experiments/autoplay/play.ts
// Env: ADVENTURE (veyr) · CHAR (a file in characters/, default Ifrit) · PERSONA (personas.ts; random) · TURNS (40, the
// bot's lines) · END (1: end the session so hydration runs too; 0: stop without) · JUDGE (1) · KEEP (0: delete the scratch
// campaign afterwards) · TURN_TIMEOUT (secs the DM gets per reply, 300) · LOCAL_MODEL (openai/gpt-oss-20b).
// LLM_STUB=1 is a dry run of the plumbing: the game's models are the stub, the bot says canned lines, no judge.
// Nothing paid runs: localOnly.ts points every feature at the local model and blanks the API keys, and refuses to start
// if that didn't hold.
import 'dotenv/config';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import type { Character, ChatPayload, CheckRequest, Poll, TurnOrderEntry } from 'shared';
import { SKILL_ABILITY } from 'shared';
import { LLM_STUB } from '@/providers/stub.ts';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { forceLocalOnly, localAdapter } from './localOnly.ts';
import { pickPersona } from './personas.ts';
import { partyBody } from './characters.ts';
import { combatLine, nextLine } from './bot.ts';
import { judgeSession } from './judge.ts';
import { AUTOPLAY_DIR, type Finding } from './findings.ts';

const env = (k: string, d: string) => process.env[k] ?? d;
const ADVENTURE = env('ADVENTURE', 'veyr');
const CHAR = env('CHAR', 'Ifrit');
const PERSONA = pickPersona(process.env.PERSONA);
const TURNS = Number(env('TURNS', '40'));
const END = env('END', '1') !== '0';
const JUDGE = env('JUDGE', '1') !== '0' && !LLM_STUB;
const KEEP = env('KEEP', '0') === '1';
const TURN_TIMEOUT = Number(env('TURN_TIMEOUT', '300')) * 1000;
const QUIET_MS = 5000;
const MAX_FIGHT_TURNS = 30;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const isDm = (m: ChatPayload) => m.senderName === 'Virtual DM' || m.senderName.endsWith('(Virtual DM)');
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
const SLUG = `__autoplay-${ADVENTURE}-${stamp}`.toLowerCase();

// Before anything reads config.json: every model local, or no run at all.
const local = await forceLocalOnly(); // image + audio off and keys blank in a stub run too
const modelNote = LLM_STUB ? 'LLM_STUB — stub models, canned bot lines' : local;
const { app, httpServer, activeSessions } = await import('@/state.ts');
const { campaignsRouter } = await import('@/routes/campaigns.ts');
const { registerSocketHandlers } = await import('@/socketHandlers/index.ts');
const { copyAdventureToCampaign } = await import('@/adventures/storage.ts');
const { getCharacter, deleteCampaign } = await import('@/storage.ts');
const { audit } = await import('./audit.ts');

const llm: StoryProviderAdapter | null = LLM_STUB ? null : await localAdapter();
const CANNED = ['I look around and take in the place.', '"What is going on here?"', 'I walk over to the nearest person and ask what they need.', 'I examine the closest thing that looks important.', '"Is there work for someone like me?"'];

console.log(`[autoplay] ${SLUG} — ${ADVENTURE} as ${CHAR} (${PERSONA}), ${TURNS} turns, ${modelNote}`);

// ── world ──────────────────────────────────────────────────────────────────────
await copyAdventureToCampaign(ADVENTURE, SLUG, `Autoplay ${ADVENTURE} ${stamp}`);
app.use('/api/campaigns', campaignsRouter);
registerSocketHandlers();
await new Promise<void>(r => httpServer.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;

const created = await fetch(`${url}/api/campaigns/${SLUG}/party`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(await partyBody(CHAR, `autoplay-${stamp}`)),
}).then(r => r.json() as Promise<{ id?: string; token?: string; error?: string }>);
if (!created.id || !created.token) throw new Error(`character creation failed: ${created.error ?? 'no id'}`);
const charId = created.id;
const me = async () => (await getCharacter(SLUG, charId))!;
const name = (await me()).name;

// ── what the player sees ───────────────────────────────────────────────────────
const chat: ChatPayload[] = [];
const extra: Finding[] = [];
const notes: string[] = [];
let thinking = false, inCombat = false, myTurn = false, encounterPending = false, sessionEnded = false;
let lastActivity = Date.now();
let order: TurnOrderEntry[] = [];
const rolled = new Set<number>();
const touch = () => { lastActivity = Date.now(); };

const socket: Socket = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, characterId: charId, token: created.token } });
await new Promise<void>((resolve, reject) => { socket.on('connect', () => resolve()); socket.on('connect_error', reject); });
socket.on('chat:message', (m: ChatPayload) => {
  chat.push(m); touch();
  if (m.senderName === 'System' && /^Session ended/.test(m.text)) sessionEnded = true;
});
socket.on('session:recap', (m: { text: string; senderName: string; checkRequests?: CheckRequest[] }) => { chat.push({ ...m, timestamp: Date.now() }); touch(); });
socket.on('dm:thinking', (on: boolean) => { thinking = on; touch(); });
socket.on('encounter:generating', () => { encounterPending = true; touch(); });
socket.on('combat:state', (on: boolean) => { inCombat = on; encounterPending = false; if (!on) myTurn = false; touch(); });
socket.on('combat:turn:order', (entries: TurnOrderEntry[]) => { order = entries; });
socket.on('combat:turn', (t: { actorName: string }) => { myTurn = t.actorName === name; touch(); });
socket.onAny(() => touch());
// A vote with no timeout would hold the table: the bot takes the first option and says so in the report.
socket.on('poll:open', (poll: Poll) => {
  if (!poll.eligible.includes(charId) || !poll.options.length) return;
  notes.push(`voted "${poll.options[0]}" on "${poll.question}"`);
  socket.emit('poll:vote', { pollId: poll.id, option: poll.options[0]! });
});

/** Until the DM has gone quiet: not thinking, no encounter being built, nothing new for QUIET_MS. False on timeout. */
async function settle(what: string, timeout = TURN_TIMEOUT): Promise<boolean> {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (!thinking && !encounterPending && Date.now() - lastActivity > QUIET_MS) return true;
    await sleep(500);
  }
  extra.push({ detector: 'stalledTurn', severity: 'bug', msgIndex: chat.length - 1, signature: `stalledTurn:${SLUG}:${chat.length}`, summary: `no settled reply within ${timeout / 1000}s after ${what}` });
  return false;
}

/** Every check or save the DM asked of the bot, not yet rolled. */
async function rollPending(): Promise<boolean> {
  let any = false;
  for (const [i, m] of chat.entries()) {
    if (rolled.has(i)) continue;
    rolled.add(i);
    for (const req of (m.checkRequests ?? []).filter(r => r.player === name)) {
      const stat = req.type === 'check' ? SKILL_ABILITY[req.skill] ?? req.skill.slice(0, 3).toLowerCase() : req.skill.slice(0, 3).toLowerCase();
      socket.emit(req.type === 'check' ? 'roll:check' : 'roll:save', { campaignId: SLUG, characterId: charId, stat, ...(req.type === 'check' ? { skill: req.skill } : {}) });
      any = true;
      await settle(`a ${req.skill} ${req.type}`);
    }
  }
  return any;
}

async function say(text: string) {
  console.log(`[autoplay] ${name}: ${text}`);
  socket.emit('chat:message', { text, senderName: name });
  touch();
  await sleep(3000); // the DM's batch window opens before dm:thinking does
  await settle(`"${text.slice(0, 60)}"`);
}

let canned = 0;
const line = async () => llm ? nextLine(llm, await me(), PERSONA, chat) : CANNED[canned++ % CANNED.length]!;

/** One of the bot's fight turns: say the action on its own turn, let it resolve, end the turn if it's still ours. */
async function fightTurn() {
  const foes = order.filter(e => !e.isPlayer && e.name !== name).map(e => e.name);
  const action = llm ? await combatLine(llm, await me(), PERSONA, chat, foes) : `I attack ${foes[0] ?? 'the nearest enemy'}.`;
  await say(action);
  await rollPending();
  if (myTurn && inCombat) { socket.emit('combat:turn:end'); myTurn = false; touch(); await settle('ending the turn'); }
}

// ── play ───────────────────────────────────────────────────────────────────────
const startedAt = Date.now();
let turns = 0, fights = 0, fightTurns = 0, wasInCombat = false;
socket.emit('session:start', { campaignId: SLUG });
await sleep(2000);
await settle('the session start', TURN_TIMEOUT * 2);

try {
  while (turns < TURNS) {
    if ((await me()).currentHp === 0 && !inCombat) { notes.push('the bot went down — run over'); break; }
    if (!activeSessions.has(SLUG)) { notes.push('the session ended on its own (a wipe or a finale)'); break; }
    if (await rollPending()) continue;
    if (inCombat && !wasInCombat) { fights++; fightTurns = 0; }
    wasInCombat = inCombat;
    if (inCombat) {
      if (myTurn) {
        if (++fightTurns > MAX_FIGHT_TURNS) { extra.push({ detector: 'stalledTurn', severity: 'bug', signature: `stalledTurn:${SLUG}:fight-${fights}`, summary: `a fight ran past ${MAX_FIGHT_TURNS} of the bot's turns` }); break; }
        await fightTurn();
        continue;
      }
      // Someone else's turn: wait for ours (or the fight's end), not forever.
      const until = Date.now() + TURN_TIMEOUT;
      while (inCombat && !myTurn && activeSessions.has(SLUG) && Date.now() < until) await sleep(500);
      if (inCombat && !myTurn && activeSessions.has(SLUG)) { extra.push({ detector: 'stalledTurn', severity: 'bug', signature: `stalledTurn:${SLUG}:wait-${fights}`, summary: `the bot's turn never came within ${TURN_TIMEOUT / 1000}s of a fight` }); break; }
      await settle('the enemies\' turns');
      continue;
    }
    turns++;
    await say(await line());
  }
} catch (err) {
  extra.push({ detector: 'runner', severity: 'bug', signature: `runner:${SLUG}`, summary: `the run crashed: ${(err as Error).message}` });
  console.error(err);
}

// ── end, audit, report ─────────────────────────────────────────────────────────
if (END && activeSessions.has(SLUG)) {
  socket.emit('session:end', { campaignId: SLUG });
  const until = Date.now() + TURN_TIMEOUT * 3;
  while (!sessionEnded && Date.now() < until) await sleep(1000);
  if (!sessionEnded) extra.push({ detector: 'stalledTurn', severity: 'bug', signature: `stalledTurn:${SLUG}:end`, summary: 'session processing never reported back' });
}
if (JUDGE && llm) {
  console.log('[autoplay] judging…');
  extra.push(...await judgeSession(llm, SLUG, chat));
}
const dir = path.join(AUTOPLAY_DIR, `run-${SLUG.replace(/^__autoplay-/, '')}`);
const minutes = ((Date.now() - startedAt) / 60000).toFixed(1);
notes.unshift(`${ADVENTURE} as ${CHAR} (${PERSONA}) · ${turns} turns · ${fights} fight(s) · ${minutes} min · ${modelNote}`, `scratch campaign ${SLUG}${KEEP ? ' (kept)' : ' (deleted)'}`);
const { findings, fresh } = await audit(SLUG, END && sessionEnded ? undefined : 'live', extra, dir, notes, `autoplay-${ADVENTURE}`);
console.log(`[autoplay] ${findings.length} finding(s), ${fresh.length} new — ${path.join(dir, 'report.md')}`);

socket.close();
if (!KEEP) await deleteCampaign(SLUG).catch(err => console.error('[autoplay] cleanup failed:', err));
httpServer.close();
process.exit(0);
