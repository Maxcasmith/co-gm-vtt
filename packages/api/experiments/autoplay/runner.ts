// The autoplay game loop (docs/AUTOPLAY-PLAN.md), shared by free play (play.ts) and scripted scenarios (scenario.ts):
// one in-process server per process, one scratch campaign per game, the bot on a real socket. Everything runs on the
// local model (localOnly.ts) — fights and dungeons skipped as won unless FIGHTS=1 (src/effects.ts).
import 'dotenv/config';
import fs from 'node:fs/promises';
import { unlinkSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import type { BoardView, Character, ChatPayload, CheckRequest, Hex, Poll, TurnOrderEntry } from 'shared';
import { MARCH_STEP_MS, SKILL_ABILITY, findRoute, trackOf, trackTown } from 'shared';
import { LLM_STUB } from '@/providers/stub.ts';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { forceLocalOnly, localAdapter } from './localOnly.ts';
import type { PersonaName } from './personas.ts';
import { partyBody } from './characters.ts';
import { combatLine, nextLine, stuck } from './bot.ts';
import { judgeSession } from './judge.ts';
import { AUTOPLAY_DIR, type Finding } from './findings.ts';
import type { View } from './scenarios/types.ts';

if (process.env.FIGHTS !== '1') process.env.AUTOPLAY_NO_FIGHTS = '1';

const API = path.resolve(import.meta.dirname, '../..');
export const FIXTURES = path.join(import.meta.dirname, 'fixtures');
const env = (k: string, d: string) => process.env[k] ?? d;
export const TURN_TIMEOUT = Number(env('TURN_TIMEOUT', '300')) * 1000;
const QUIET_MS = 5000;
const MAX_FIGHT_TURNS = 30;
/** The bot's same ask this many times in a row is the harness going in circles (4.2). */
const MAX_REPEATS = 4;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
export const isDm = (m: ChatPayload) => m.senderName === 'Virtual DM' || m.senderName.endsWith('(Virtual DM)');
const CANNED = ['I look around and take in the place.', '"What is going on here?"', 'I walk over to the nearest person and ask what they need.', 'I examine the closest thing that looks important.', '"Is there work for someone like me?"'];

// ── one server per process ───────────────────────────────────────────────────

type Server = { url: string; modelNote: string; llm: StoryProviderAdapter | null; mods: Awaited<ReturnType<typeof loadMods>> };
let server: Server | null = null;

async function loadMods() {
  return {
    state: await import('@/state.ts'),
    storage: await import('@/storage.ts'),
    adventures: await import('@/adventures/storage.ts'),
    worldMap: await import('@/worldMap.ts'),
    events: await import('@/storyEvents/store.ts'),
    partyGroups: await import('@/partyGroups.ts'),
    audit: await import('./audit.ts'),
  };
}

/** One autoplay process at a time: two at once share the local model and the day log, and each one's checks read the
 * other's lines (2026-11-24: a stray second suite doubled every result). The lock holds the pid; a dead one is stale. */
async function takeLock(): Promise<void> {
  const lock = path.join(AUTOPLAY_DIR, '.lock');
  const held = Number(await fs.readFile(lock, 'utf8').catch(() => '0'));
  if (held && held !== process.pid) {
    let alive = true;
    try { process.kill(held, 0); } catch { alive = false; }
    if (alive) throw new Error(`another autoplay run (pid ${held}) is going — wait for it, or delete ${lock} if it's gone`);
  }
  await fs.mkdir(AUTOPLAY_DIR, { recursive: true });
  await fs.writeFile(lock, String(process.pid));
  process.on('exit', () => { try { unlinkSync(lock); } catch { /* already gone */ } });
}

export async function boot(): Promise<Server> {
  if (server) return server;
  await takeLock();
  // Before anything reads config.json: every model local, or no run at all.
  const local = await forceLocalOnly(); // image + audio off and keys blank in a stub run too
  const mods = await loadMods();
  const { campaignsRouter } = await import('@/routes/campaigns.ts');
  const { sessionControlRouter } = await import('@/sessionStart.ts');
  const { registerSocketHandlers } = await import('@/socketHandlers/index.ts');
  mods.state.app.use('/api/campaigns', campaignsRouter);
  mods.state.app.use('/api/campaigns', sessionControlRouter);
  registerSocketHandlers();
  await new Promise<void>(r => mods.state.httpServer.listen(0, '127.0.0.1', r));
  server = {
    url: `http://127.0.0.1:${(mods.state.httpServer.address() as AddressInfo).port}`,
    modelNote: LLM_STUB ? 'LLM_STUB — stub models, canned bot lines' : local,
    llm: LLM_STUB ? null : await localAdapter(),
    mods,
  };
  return server;
}

export function shutdown(): never {
  server?.mods.state.httpServer.close();
  process.exit(0);
}

/** A fixture is a campaign snapshot: copied as it is, with a fresh identity (as copyAdventureToCampaign gives one). */
async function copyFixture(name: string, slug: string, label: string): Promise<void> {
  const dst = path.join(API, 'storage/campaigns', slug);
  await fs.cp(path.join(FIXTURES, name), dst, { recursive: true });
  const metaFile = path.join(dst, 'world.json');
  const meta = JSON.parse(await fs.readFile(metaFile, 'utf8')) as Record<string, unknown>;
  await fs.writeFile(metaFile, JSON.stringify({ ...meta, id: randomUUID(), name: label, campaignDir: slug }, null, 2));
}

/** Each planned quest's site, by quest id (quests/plan.ts writes quest-plans/<id>.json). */
async function sitesOf(slug: string): Promise<Record<string, { slug: string; name: string }>> {
  const dir = path.join(API, 'storage/campaigns', slug, 'quest-plans');
  const out: Record<string, { slug: string; name: string }> = {};
  for (const f of await fs.readdir(dir).catch(() => [] as string[])) {
    const plan = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')) as { questId?: string; site?: { slug: string; name: string } };
    if (plan.questId && plan.site) out[plan.questId] = { slug: plan.site.slug, name: plan.site.name };
  }
  return out;
}

// ── one game ─────────────────────────────────────────────────────────────────

export interface GameOptions { adventure: string; fixture?: boolean; char: string; persona: PersonaName; label: string; setup?: (cid: string) => Promise<void> }

export type Game = Awaited<ReturnType<typeof startGame>>;

export async function startGame(o: GameOptions) {
  const { url, llm, modelNote, mods } = await boot();
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
  const slug = `__autoplay-${o.label}-${stamp}`.toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
  const { getCharacter, readQuests, readWorldMap } = mods.storage;
  if (o.fixture) await copyFixture(o.adventure, slug, `Autoplay ${o.label} ${stamp}`);
  else await mods.adventures.copyAdventureToCampaign(o.adventure, slug, `Autoplay ${o.label} ${stamp}`);
  await o.setup?.(slug);

  const created = await fetch(`${url}/api/campaigns/${slug}/party`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(await partyBody(o.char, `autoplay-${stamp}`)),
  }).then(r => r.json() as Promise<{ id?: string; token?: string; error?: string }>);
  if (!created.id || !created.token) throw new Error(`character creation failed: ${created.error ?? 'no id'}`);
  const charId = created.id;
  const me = async (): Promise<Character> => (await getCharacter(slug, charId))!;
  const name = (await me()).name;
  const startedAt = Date.now();

  // ── what the player sees ──
  const chat: ChatPayload[] = [];
  const extra: Finding[] = [];
  const notes: string[] = [];
  let thinking = false, inCombat = false, myTurn = false, encounterPending = false, sessionEnded = false, mapNote = '';
  let lastActivity = Date.now(), repeats = 0, canned = 0;
  let order: TurnOrderEntry[] = [];
  const rolled = new Set<number>();
  const touch = () => { lastActivity = Date.now(); };

  const socket: Socket = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: slug, characterId: charId, token: created.token } });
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
  // The map's refusals come back on the attack-blocked channel (socketHandlers/worldMap.ts `blocked`).
  socket.on('combat:attack:blocked', (m: { reason?: string }) => { mapNote = m?.reason ?? 'blocked'; });
  socket.onAny(() => touch());
  // A board read opens an overlay for the reader (actions.ts), not chat: the bot reads it as a player would.
  socket.on('board:open', (board: BoardView) => {
    const list = board.missives.map(m => `${m.title} — ${m.body} (${m.reward}; ${m.poster}, ${m.address})`).join(' | ');
    chat.push({ text: `The board at ${board.place}: ${list || 'nothing pinned'}`, senderName: 'Board', timestamp: Date.now() });
  });
  // A vote with no timeout would hold the table: the bot takes the first option and says so in the report.
  socket.on('poll:open', (poll: Poll) => {
    if (!poll.eligible.includes(charId) || !poll.options.length) return;
    notes.push(`voted "${poll.options[0]}" on "${poll.question}"`);
    socket.emit('poll:vote', { pollId: poll.id, option: poll.options[0]! });
  });

  const { loadLog } = mods.audit;
  const logLines = async () => (await loadLog(startedAt - 1000, Date.now() + 1000)).map(l => l.line);

  /** Until the DM has gone quiet: not thinking, no encounter being built, no repair pass still running (a missed event
   * landed after the check and the scratch campaign was gone — autoplay 2026-11-25), nothing new for QUIET_MS. False on timeout. */
  async function settle(what: string, timeout = TURN_TIMEOUT): Promise<boolean> {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      if (!thinking && !encounterPending && !mods.state.repairsInFlight.has(slug) && Date.now() - lastActivity > QUIET_MS) return true;
      await sleep(500);
    }
    extra.push({ detector: 'stalledTurn', severity: 'bug', msgIndex: chat.length - 1, signature: `stalledTurn:${slug}:${chat.length}`, summary: `no settled reply within ${timeout / 1000}s after ${what}` });
    return false;
  }

  /** Until the DM has answered (a DM line after `from`), then gone quiet — a roll's answer can come after a silence. */
  async function reply(from: number, what: string): Promise<boolean> {
    const until = Date.now() + TURN_TIMEOUT;
    while (!chat.slice(from).some(isDm) && Date.now() < until) await sleep(500);
    return settle(what, Math.max(1000, until - Date.now()));
  }

  /** Every check or save the DM asked of the bot, not yet rolled. */
  async function rollPending(): Promise<boolean> {
    let any = false;
    for (const [i, m] of chat.entries()) {
      if (rolled.has(i)) continue;
      rolled.add(i);
      for (const req of (m.checkRequests ?? []).filter(r => r.player === name)) {
        const stat = req.type === 'check' ? SKILL_ABILITY[req.skill] ?? req.skill.slice(0, 3).toLowerCase() : req.skill.slice(0, 3).toLowerCase();
        const from = chat.length;
        socket.emit(req.type === 'check' ? 'roll:check' : 'roll:save', { campaignId: slug, characterId: charId, stat, ...(req.type === 'check' ? { skill: req.skill } : {}) });
        any = true;
        await reply(from, `a ${req.skill} ${req.type}`);
      }
    }
    return any;
  }

  async function say(text: string) {
    console.log(`[autoplay] ${name}: ${text}`);
    const from = chat.length;
    socket.emit('chat:message', { text, senderName: name });
    touch();
    await reply(from, `"${text.slice(0, 60)}"`);
  }

  /** The bot's next line toward `goal`. Going round in circles: told to drop it; MAX_REPEATS times, a harness finding. */
  async function botLine(goal?: string): Promise<string | null> {
    const circling = stuck(chat, name);
    repeats = circling ? repeats + 1 : 0;
    if (repeats >= MAX_REPEATS - 2) {
      extra.push({ detector: 'botLoop', severity: 'bug', source: 'harness', msgIndex: chat.length - 1, signature: `botLoop:${slug}:${chat.length}`, summary: `the bot asked the same thing ${MAX_REPEATS} times in a row` });
      repeats = 0;
      return null;
    }
    return llm ? nextLine(llm, await me(), o.persona, chat, goal, circling) : CANNED[canned++ % CANNED.length]!;
  }

  /** One of the bot's fight turns: say the action on its own turn, let it resolve, end the turn if it's still ours. */
  async function fightTurn() {
    const foes = order.filter(e => !e.isPlayer && e.name !== name).map(e => e.name);
    await say(llm ? await combatLine(llm, await me(), o.persona, chat, foes) : `I attack ${foes[0] ?? 'the nearest enemy'}.`);
    await rollPending();
    if (myTurn && inCombat) { socket.emit('combat:turn:end'); myTurn = false; touch(); await settle('ending the turn'); }
  }

  /** Rolls owed, then a fight turn or a wait for one. True when that took the turn (the bot shouldn't also talk). */
  let fights = 0, fightTurns = 0, wasInCombat = false;
  async function upkeep(): Promise<boolean | 'over'> {
    if (!mods.state.activeSessions.has(slug)) { notes.push('the session ended on its own (a wipe or a finale)'); return 'over'; }
    if ((await me()).currentHp === 0 && !inCombat) { notes.push('the bot went down — run over'); return 'over'; }
    if (await rollPending()) return true;
    if (inCombat && !wasInCombat) { fights++; fightTurns = 0; }
    wasInCombat = inCombat;
    if (!inCombat) return false;
    if (myTurn) {
      if (++fightTurns > MAX_FIGHT_TURNS) { extra.push({ detector: 'stalledTurn', severity: 'bug', signature: `stalledTurn:${slug}:fight-${fights}`, summary: `a fight ran past ${MAX_FIGHT_TURNS} of the bot's turns` }); return 'over'; }
      await fightTurn();
      return true;
    }
    const until = Date.now() + TURN_TIMEOUT;
    while (inCombat && !myTurn && mods.state.activeSessions.has(slug) && Date.now() < until) await sleep(500);
    if (inCombat && !myTurn && mods.state.activeSessions.has(slug)) { extra.push({ detector: 'stalledTurn', severity: 'bug', signature: `stalledTurn:${slug}:wait-${fights}`, summary: `the bot's turn never came within ${TURN_TIMEOUT / 1000}s of a fight` }); return 'over'; }
    await settle('the enemies\' turns');
    return true;
  }

  /** A walk on the world map, as the client sends it: the game's own route from the group's hex to `to`. Leaves town
   * through chat first (the map refuses a march from inside one). Resolves when the march is over. */
  async function walkTo(to: Hex, what: string): Promise<string> {
    let map = await readWorldMap(slug);
    const groups = await mods.partyGroups.getPartyGroups(slug);
    const track = trackOf(groups, name);
    if (map && trackTown(map, track)) { await say('I leave town through the gates.'); map = await readWorldMap(slug); }
    if (!map || trackTown(map, track)) return `couldn't leave town for ${what}`;
    const route = findRoute(mods.worldMap.terrainFor(map), mods.worldMap.trackHex(map, track), to);
    if (!route) return `no route to ${what}`;
    let hexes = route.hexes;
    // A march stops short at a travel event (or a day's limit): the DM tells it, the bot answers, the walk goes on.
    for (let leg = 0; leg < 6 && hexes.length; leg++) {
      mapNote = '';
      const from = chat.length;
      socket.emit('map:travel', { hexes });
      const sent = Date.now(), until = sent + TURN_TIMEOUT;
      let march: { walked: Hex[]; remaining: Hex[]; startedAt: number } | undefined;
      for (;;) {
        await sleep(1000);
        if (mapNote) return `map refused: ${mapNote}`;
        march = (await readWorldMap(slug))?.marches?.[track];
        if (march ? Date.now() >= march.startedAt + march.walked.length * MARCH_STEP_MS + 1500 : Date.now() - sent > 5000) break;
        if (Date.now() > until) return `march to ${what} never finished`;
      }
      await reply(from, `walking to ${what}`);
      hexes = march?.remaining ?? [];
      if (hexes.length) { const l = await botLine(`You were on your way to ${what}; deal with what stopped you, then carry on.`); if (l) await say(l); await upkeep(); }
    }
    const at = mods.worldMap.trackHex((await readWorldMap(slug))!, track);
    return at.q === to.q && at.r === to.r ? `walked to ${what}` : `march to ${what} stopped short`;
  }

  async function view(stepFrom: { chat: number; log: number; me?: Character }): Promise<View> {
    const log = await logLines();
    return {
      cid: slug, name, chat, log,
      step: { chat: chat.slice(stepFrom.chat), log: log.slice(stepFrom.log) },
      quests: await readQuests(slug, ['open', 'resolved', 'failed', 'undiscovered']),
      questlines: await mods.storage.readQuestlines(slug),
      sites: await sitesOf(slug),
      events: await mods.events.readEvents(slug),
      map: await readWorldMap(slug),
      here: (await mods.storage.readManifest(slug))?.currentLocation ?? null,
      talkingWith: await (async () => { const n = (await mods.storage.readManifest(slug))?.conversation?.npc; return n ? n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : null; })(),
      me: await me(),
      startMe: stepFrom.me ?? await me(),
    };
  }

  async function start() {
    await fetch(`${url}/api/campaigns/${slug}/session/start`, { method: 'POST' });
    await sleep(2000);
    await settle('the session start', TURN_TIMEOUT * 2);
  }

  /** End the session (hydration runs), judge, audit, write the report; delete the scratch campaign unless `keep`. */
  async function finish(f: { end: boolean; judge: boolean; keep: boolean; dirName: string; key: string; headline: string }) {
    if (f.end && mods.state.activeSessions.has(slug)) {
      await fetch(`${url}/api/campaigns/${slug}/session/end`, { method: 'POST' });
      const until = Date.now() + TURN_TIMEOUT * 3;
      while (!sessionEnded && Date.now() < until) await sleep(1000);
      if (!sessionEnded) extra.push({ detector: 'stalledTurn', severity: 'bug', signature: `stalledTurn:${slug}:end`, summary: 'session processing never reported back' });
    }
    if (f.judge && llm) { console.log('[autoplay] judging…'); extra.push(...await judgeSession(llm, slug, chat)); }
    const dir = path.join(AUTOPLAY_DIR, f.dirName);
    const minutes = ((Date.now() - startedAt) / 60000).toFixed(1);
    notes.unshift(`${f.headline} · ${fights} fight(s) · ${minutes} min · ${modelNote}`, `scratch campaign ${slug}${f.keep ? ' (kept)' : ' (deleted)'}`);
    const result = await mods.audit.audit(slug, f.end && sessionEnded ? undefined : 'live', extra, dir, notes, f.key);
    // The chat as the bot saw it, tags kept — the transcript to triage from once the scratch campaign is gone.
    await fs.writeFile(path.join(dir, 'transcript.md'), chat.map((m, i) => `${i} **${m.senderName}**: ${m.text.replace(/\s+/g, ' ')}`).join('\n\n'));
    socket.close();
    if (!f.keep) await mods.storage.deleteCampaign(slug).catch(err => console.error('[autoplay] cleanup failed:', err));
    return { ...result, dir };
  }

  console.log(`[autoplay] ${slug} — ${o.adventure} as ${o.char} (${o.persona}), ${modelNote}`);
  return { slug, name, charId, chat, extra, notes, llm, say, botLine, upkeep, walkTo, view, start, finish, logLines };
}

/** Records a crash of the run itself — the harness's, not the game's. */
export const crashed = (slug: string, err: unknown): Finding => ({ detector: 'runner', severity: 'bug', source: 'harness', signature: `runner:${slug}`, summary: `the run crashed: ${(err as Error).message}` });
