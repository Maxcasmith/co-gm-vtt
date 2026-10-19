// HYPOTHESIS TEST — one pass vs two pass on the same local model and the same scenarios, each method given
// its best shot. Real-size prompts: Castle Black lines get the real floor plan and the real 30 lines of chat
// before them (castle-black / castle-black-qwen session logs); Morhollow lines get the Bleeding Marches world
// as the DM sees it in that place (a throwaway copy, deleted after). Dalia's town and Lil's radio station
// are gone, so those lines keep their snapshot scene. Each scene's snapshot (stateText) rides on top as
// "right now", since the saved world is from after the moment.
//
//   one pass  the game today: the DM's real prompt for the state (reasoning medium) writes prose and tags.
//   prose first  1) the DM narrates with every tag rule taken out (reasoning medium); 2) a light pass (reasoning
//             low, forced JSON) reads the player's line and that narration and writes the commands.
//   two pass  1) a classifier (reasoning low, forced JSON) decides only whether the line is a physical action
//             the game carries out itself ("act", with its commands) or anything else ("other");
//             2) "act": the DM narrates what the game already did — the full DM prompt with its ability-check
//             step pointing at a "Game results" block, every other tag rule kept, so whatever an NPC or the
//             world does in reply (hands over a key, takes coin, starts a fight) is still tagged inline;
//             "other": the full one-pass DM handles the line — so a line the classifier won't claim costs one
//             extra call and nothing else.
//
// Scoring (both): what the engine ends up doing vs the expected JSON — checks by skill, duplicates
// collapsed, order ignored. One pass and two pass "other": the reply's tags as commands (tagsToCommands).
// Two pass "act": the classifier's commands plus the narration's tags for the DM's own decisions; a narration
// tag for the speaker's own action is ignored (the classifier owns it) and, if it differs, logged as a conflict.
//
// Honest tuning: change the classifier rules only against the tuned lines (SET=tuned); judge on all.
//
//   JEV_URL=http://192.168.0.118:8008 JEV_MODEL=openai/gpt-oss-20b npx tsx experiments/jev-intent/compare.ts
// Single pass is held as a snapshot (snapshot.one-pass.<model>.json): a line's single-pass runs are reused while
// its fingerprint — model, temperature, run count, and the exact prompt and chat it is sent — is unchanged, and
// rerun when it isn't, so a change to how single pass works retests it by itself. ONE=fresh reruns it all;
// SEED=<last-run file> fills a missing snapshot from a run made with the same prompts.
//
//   Env: RUNS (10), PASS_RUNS (9), TEMPERATURE (0.4), CLASSIFY_REASONING (low | medium), SET (all | tuned), ONLY (a src). Local servers only.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type { ChatPayload, Dungeon } from 'shared';
import { buildChatMessages, buildEntitySummaries } from '@/session-processor/index.ts';
import { buildDMSystemPrompt, buildDungeonNarrationPrompt, withGameResults, withTurnNote, NO_FACTS } from '@/session-processor/prompts.ts';
import { deleteCampaign, loadDungeons, readManifest, writeManifest } from '@/storage.ts';
import { copyAdventureToCampaign } from '@/adventures/storage.ts';
import { describeDungeonGroundTruth } from '@/dungeon/index.ts';
import { HELD_OUT, SCENARIOS, type Command, type Scenario, type Thing } from './scenarios.ts';
import { classifierPrompt, classifierSchema, fromClassifier, type ClassifierScene } from '@/session-processor/actionClassifier.ts';

const URL_ = process.env.JEV_URL ?? 'http://192.168.0.118:8008';
const MODEL = process.env.JEV_MODEL ?? 'openai/gpt-oss-20b';
const RUNS = Number(process.env.RUNS ?? 10);
const PASS_RUNS = Number(process.env.PASS_RUNS ?? 9);
const TEMPERATURE = Number(process.env.TEMPERATURE ?? 0.4);
const CLASSIFY_REASONING = (process.env.CLASSIFY_REASONING ?? 'low') as 'low' | 'medium';
const SKILLS = ['Acrobatics', 'Animal Handling', 'Arcana', 'Athletics', 'Deception', 'History', 'Insight', 'Intimidation', 'Investigation',
  'Medicine', 'Nature', 'Perception', 'Performance', 'Persuasion', 'Religion', 'Sleight of Hand', 'Stealth', 'Survival'];

// ── The scene snapshot ──
const name = (t: Thing) => `${t.name} [${t.id}]${'contents' in t && t.contents ? `, holding ${t.contents.join('; ')}` : ''}`;
const listOf = (s: Scenario, ...kinds: Thing['kind'][]) => s.here.filter(t => kinds.includes(t.kind)).map(t => `- ${name(t)}`).join('\n') || '- nothing';
const TALKING: Record<string, string> = { 'vh#33': 'Obed Marsh', 'vh#19': 'Obed Marsh', 'vh#18': 'Obed Marsh', 'mh#8': 'Mira Hollows' };

function stateText(s: Scenario): string {
  return [
    `Place: ${s.place}`,
    TALKING[s.src] ? `${s.speaker} is talking with ${TALKING[s.src]}.` : '',
    `Found here:\n${listOf(s, 'container', 'object', 'board')}`,
    s.hidden?.length ? `Undiscovered here (only a search finds them — never reveal them otherwise):\n${s.hidden.map(h => `- ${h}`).join('\n')}` : '',
    s.here.some(t => t.kind === 'offer') ? `Jobs and notices on offer:\n${listOf(s, 'offer')}` : '',
    `Ways out and nearby places:\n${listOf(s, 'exit', 'place')}`,
    `People here:\n${listOf(s, 'person')}`,
    s.here.some(t => t.kind === 'quest') ? `The party's quests:\n${listOf(s, 'quest')}` : '',
    s.spells?.length ? `${s.speaker}'s spells: ${s.spells.join(', ')}` : '',
    `${s.speaker} carries: ${Object.entries(s.carries).map(([id, n]) => `${n} [${id}]`).join(', ')}`,
  ].filter(Boolean).join('\n\n');
}

type Msg = { role: 'system' | 'user' | 'assistant'; content: string };
const SESSIONS: Record<string, string> = {
  cb: '../../storage/campaigns/castle-black/sessions/2026-10-05-001.json',
  qx: '../../storage/campaigns/castle-black-qwen-3-8-27b-q3-k-xl-model/sessions/2026-10-06-002.json',
};
const sessionCache = new Map<string, ChatPayload[]>();
/** The chat up to and including the line: the real log's 30 lines before it where one survives, else the scenario's own. */
function chatLog(s: Scenario): ChatPayload[] {
  const [prefix = '', at = ''] = s.src.split('#');
  const file = SESSIONS[prefix];
  if (file) {
    if (!sessionCache.has(prefix)) sessionCache.set(prefix, JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf-8')) as ChatPayload[]);
    const log = sessionCache.get(prefix)!, i = Number(at);
    if (log[i]?.text === s.said) return log.slice(Math.max(0, i - 30), i + 1);
    console.warn(`  (${s.src}: log line doesn't match — using the scenario's chat)`);
  }
  const lines = s.chat.map((line): ChatPayload => {
    if (/^\w+ rolls /.test(line)) return { senderName: 'System', text: line, timestamp: 0 };
    const i = line.indexOf(': ');
    return { senderName: line.slice(0, i), text: line.slice(i + 2), timestamp: 0 };
  });
  return [...lines, { senderName: s.speaker, text: s.said, timestamp: 0 }];
}

// ── The DM's real prompt, real size ──
const MARCHES = '__compare-marches__';
const MORHOLLOW_PLACE: Record<string, string> = { cr: 'chainwright-s-waystation', mh: 'the-flood-gate' };
let castleBlack: Dungeon;
const rightNow = (s: Scenario) => `## Right now (this moment — where it differs, it overrides the notes above)\n${stateText(s)}`;

async function dmSystem(s: Scenario): Promise<string> {
  const party = `- ${s.speaker}: inventory — ${Object.values(s.carries).join(', ')}; currency — none`;
  const prefix = s.src.split('#')[0]!;
  if (prefix === 'cb' || prefix === 'qx' || prefix === 'ou') {
    const room = s.place.split(' (')[0]!.split(':')[0]!;
    const r = prefix === 'ou' ? undefined : castleBlack.rooms.find(x => x.name === room);
    const plan = r ? `${describeDungeonGroundTruth(castleBlack, { [s.speaker]: { gx: r.x + Math.floor(r.width / 2), gy: r.y + Math.floor(r.height / 2) } })}\n\n` : '';
    const names = [s.speaker, ...s.here.filter(t => t.kind === 'person' && t.party).map(t => t.name)];
    return buildDungeonNarrationPrompt({
      dungeonName: prefix === 'ou' ? 'the flooded city' : 'Castle Black', dungeonQuests: [], characterNames: names, characterSummaries: party,
      groundTruth: plan + rightNow(s), combatActive: false, hasLockedDoor: !!r && castleBlack.entities.some(e => e.type === 'door' && e.doorState === 'locked'),
      hasPickTools: 'lockpick' in s.carries || 'trap-disarm-kit' in s.carries, someoneDied: false,
    });
  }
  let world = '';
  const place = MORHOLLOW_PLACE[prefix];
  if (place) {
    const m = (await readManifest(MARCHES))!;
    await writeManifest(MARCHES, { ...m, currentLocation: place, npcs: [], factions: [], connectedZones: [] });
    world = `${await buildEntitySummaries(MARCHES, 'all')}\n\n`;
  }
  const talking = TALKING[s.src];
  return buildDMSystemPrompt(place ? 'The Bleeding Marches' : 'Spindle Row', 'campaign', world + rightNow(s), party, ['fantasy'], [], talking ? 'conversation' : 'explore', {
    ...NO_FACTS, townBoard: s.here.some(t => t.kind === 'board'), ...(talking ? { conversationWith: talking } : {}),
  });
}

// ── Calls ──
let schemaMisses = 0;
type Call = { text: string; ms: number; input: number; output: number; reasoning: number };
// A dropped connection to the local server is retried once; an HTTP error is not.
async function call(messages: Msg[], reasoning: 'low' | 'medium', schema?: object): Promise<Call> {
  try { return await callOnce(messages, reasoning, schema); }
  catch (err) { if (!(err instanceof TypeError)) throw err; console.warn(`  (connection dropped, retrying: ${err.message})`); return callOnce(messages, reasoning, schema); }
}

async function callOnce(messages: Msg[], reasoning: 'low' | 'medium', schema?: object): Promise<Call> {
  const started = performance.now();
  const r = await fetch(`${URL_.replace(/\/$/, '')}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, temperature: TEMPERATURE, max_tokens: 4000, reasoning_effort: reasoning, messages,
      ...(schema ? { response_format: { type: 'json_schema', json_schema: { name: 'commands', strict: true, schema } } } : {}),
    }),
  });
  if (!r.ok) {
    const text = await r.text();
    // The server couldn't parse the model's reply into its own format (a forced-JSON answer that didn't fit,
    // or gpt-oss's channels coming out malformed): no answer, as the game would treat it — the classifier
    // hands the line to the DM, the extractor finds nothing, a narration is an empty reply. Counted, not fatal.
    if (r.status === 400 && text.includes('does not match')) {
      schemaMisses++;
      return { text: '', ms: performance.now() - started, input: 0, output: 0, reasoning: 0 };
    }
    throw new Error(`HTTP ${r.status} ${text}`);
  }
  const body = (await r.json()) as { choices: { message?: { content?: string } }[]; usage?: { prompt_tokens: number; completion_tokens: number; completion_tokens_details?: { reasoning_tokens?: number } } };
  return {
    text: body.choices[0]?.message?.content ?? '', ms: performance.now() - started,
    input: body.usage?.prompt_tokens ?? 0, output: body.usage?.completion_tokens ?? 0, reasoning: body.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
  };
}

// ── Tags → commands (what the engine runs for each tag) ──
const words = (t: string) => new Set(t.toLowerCase().match(/[a-z]{4,}/g) ?? []);
const overlap = (a: string, b: string) => [...words(a)].some(w => words(b).has(w));
// What the DM decides in either method — a narration tag for these is never a conflict.
const DM_CMDS = new Set(['read', 'reward', 'resolve']);

export function tagsToCommands(reply: string, s: Scenario): Command[] {
  const out: Command[] = [];
  const open = s.here.filter((t): t is Extract<Thing, { kind: 'container' }> => t.kind === 'container' && !!t.contents);
  const pick = <T extends { id: string; name: string }>(things: T[], text: string) => (things.find(t => overlap(t.name, text)) ?? (things.length === 1 ? things[0] : undefined))?.id ?? '?';
  const carried = Object.entries(s.carries).map(([id, n]) => ({ id, name: n }));
  // The speaker's ITEM_REMOVEs in this reply — paired with a pickup for someone else, that's a give.
  const removed = [...reply.matchAll(/\[\[ITEM_REMOVE:([^|\]]+)\|([^|\]]+)/g)]
    .filter(m => m[1]!.trim().toLowerCase() === s.speaker.toLowerCase()).map(m => pick(carried, m[2]!));
  for (const [, tag, body = ''] of reply.matchAll(/\[\[([A-Z_]+)(?::([^\]]*))?\]\]/g)) {
    if (tag === 'REQUEST_CHECK' || tag === 'REQUEST_SAVE') out.push({ cmd: 'check', skill: body.split('|')[1]?.trim() ?? '' });
    // The player ends at ":" — or "|", which the game also accepts (tag-processor.ts TAG_RE).
    else if ((tag!.startsWith('PICKED_UP_') || tag === 'CURRENCY_ADD') && body.split(/[:|]/)[0]!.trim().toLowerCase() !== s.speaker.toLowerCase()) {
      // Into someone else's hands: a give when the speaker's ITEM_REMOVE for it is in the same reply; alone it's
      // only the receiver's half ("add") — the giver keeps theirs.
      const [who = '', ...rest] = body.split(/[:|]/);
      const item = pick(carried, rest.join(':'));
      out.push({ cmd: removed.includes(item) ? 'give' : 'add', to: pick(s.here.filter(t => t.kind === 'person'), who), item });
    } else if (tag!.startsWith('PICKED_UP_') || tag === 'CURRENCY_ADD') out.push({ cmd: 'take', from: open.find(c => c.contents!.some(i => overlap(i, body)))?.id ?? (open.length === 1 ? open[0]!.id : '?') });
    // A spell of their own is a cast; anything else (a scroll) is the item it came from.
    else if (tag === 'CAST_SPELL' && s.spells?.some(sp => overlap(sp, body))) out.push({ cmd: 'cast', spell: s.spells.find(sp => overlap(sp, body))!, on: 'self' });
    else if (tag === 'CAST_SPELL' || tag === 'ITEM_USED') out.push({ cmd: 'use', item: pick(carried, body) });
    else if (tag === 'MISSIVE') out.push({ cmd: 'read', target: s.here.find(t => t.kind === 'board')?.id ?? '?' });
    // Re-adding a quest the party already holds changes nothing (effects.ts keeps it open) — not a command.
    else if (tag === 'QUEST_ADD' && s.here.some(t => t.kind === 'quest' && t.id === body.split('|')[0]!.trim())) continue;
    else if (tag === 'QUEST_ADD' || tag === 'MISSIVE_TAKE') out.push({ cmd: 'accept', offer: pick(s.here.filter(t => t.kind === 'offer'), body) });
    else if (tag === 'QUEST_REWARD') out.push({ cmd: 'reward', quest: pick(s.here.filter(t => t.kind === 'quest'), body) });
    else if (tag === 'QUEST_RESOLVE') out.push({ cmd: 'resolve', quest: pick(s.here.filter(t => t.kind === 'quest'), body) });
    else if (tag === 'LEAVE') out.push({ cmd: 'travel', to: s.here.find(t => t.id === 'leave-town')?.id ?? '?' });
    else if (tag === 'TRAVEL' || tag === 'DUNGEON_GEN') out.push({ cmd: 'travel', to: pick(s.here.filter(t => t.kind === 'place' || t.kind === 'exit'), body) });
    else if (tag === 'SCENE_BUILD') {
      // Moving between a town's own places is a SCENE_BUILD of the new place (prompts.ts, World map tags).
      const place = s.here.filter(t => t.kind === 'place').find(t => overlap(t.name, body.split(':')[0]!));
      if (place) out.push({ cmd: 'travel', to: place.id });
    }
  }
  return out;
}

// Checks by skill, duplicates collapsed, order ignored.
export const reduce = (cs: Command[]) => JSON.stringify([...new Set(cs.map(c => {
  const { target: _t, ...rest } = c;
  return JSON.stringify(Object.fromEntries(Object.entries(c.cmd === 'check' ? rest : c).sort()));
}))].sort());

// ── Two pass, step 1: the classifier — the game's own (session-processor/actionClassifier.ts) ──
const classifierScene = (s: Scenario): ClassifierScene => ({
  speaker: s.speaker, place: s.place, here: s.here, carries: s.carries, usable: Object.keys(s.carries), ...(s.spells ? { spells: s.spells } : {}), ...(TALKING[s.src] ? { talkingWith: TALKING[s.src]! } : {}),
});

// ── Two pass, step 2: the game's own prompt helpers (prompts.ts withGameResults / withTurnNote) ──
// What the game did, in the engine's words (actions.ts runActions says the same).
function gameResults(s: Scenario, cs: Command[]): string[] {
  const n = (id = '') => s.here.find(t => t.id === id)?.name ?? s.carries[id] ?? id;
  const say: Record<string, (c: Command) => string> = {
    check: c => `showed ${s.speaker} a ${c.skill} check button${c.target && c.target !== 'area' ? ` for ${n(c.target)}` : ''}. Write only the setup — what they do and the build-up — and stop; the result comes from the roll`,
    open: c => `opened ${n(c.target)}`, take: c => `moved what was in ${n(c.from)} into ${s.speaker}'s inventory`,
    give: c => `moved one ${n(c.item)} from ${s.speaker} to ${n(c.to)}`, use: c => `used ${n(c.item)} for ${s.speaker}`,
    cast: c => `${s.speaker} cast ${c.spell}. Narrate the casting and only what the spell itself does`,
    accept: c => `added ${n(c.offer)} to the party's quests`, travel: c => `moved the party to ${n(c.to)}`,
  };
  return cs.map(c => say[c.cmd]?.(c) ?? c.cmd);
}

// ── Prose first: the DM narrates (no tags), then a light pass reads the narration and writes the commands ──
const NARRATE_ONLY = `## Narration only
Write the narration and nothing else — no [[tags]] of any kind: the game reads your reply and makes the changes itself. When the player's action needs a roll, write only the setup, end with "Roll <Skill>." and stop.`;
/** The DM prompt with every tag rule taken out — sections about tags, then any line that shows one. */
function narrateOnlySystem(system: string): string {
  // A roll rule is rewritten rather than dropped — it was phrased as its tag, and without it rolls stopped being asked for.
  return `${system.split(/\n(?=## )/).filter(sec => !/^## [^\n]*\btags?\b/i.test(sec)).join('\n')
    .replace(/\[\[REQUEST_(CHECK|SAVE):[^\]]*\]\]/g, '"Roll <Skill>."')
    .split('\n').filter(line => !line.includes('[[')).join('\n')}\n\n${NARRATE_ONLY}`;
}

const EXTRACT = `You read one turn of a tabletop game — the player's message and the game master's reply — and list what the game must now do so its state matches the reply.

  roll     the reply asks the player for a skill roll (it ends "Roll X." or sets one up) — that skill
  open     the reply opens a container or door
  take     the reply has the player pick up or stash what is in a container — from that container; or pull a posted notice down — from that notice
  give     the player hands one of their own items to someone here
  use      the player drinks, reads, applies or activates one of their own items
  travel   the reply has the party go through a way out or to a named place
  accept   the player says they'll do a job someone here offered (or pulls its notice down), and the reply doesn't refuse — the reply may only be the person's answer
  read     the reply reads out the notices on a notice board
  reward   someone in the reply agrees a price for a quest the party already holds
  resolve  the reply confirms a quest the party holds is complete

Only what the reply actually makes happen, each thing once — handing a potion to someone is give, not also use. Talk, questions and descriptions where nothing changes: no commands.`;

function extractSchema(s: Scenario) {
  const ids = (...kinds: Thing['kind'][]) => s.here.filter(t => kinds.includes(t.kind)).map(t => t.id);
  const items = Object.keys(s.carries);
  const variant = (cmd: string, fields: Record<string, string[]>) => Object.values(fields).every(v => v.length)
    ? [{ type: 'object', properties: { cmd: { const: cmd }, ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { enum: v }])) }, required: ['cmd', ...Object.keys(fields)], additionalProperties: false }]
    : [];
  return {
    type: 'object',
    properties: { commands: { type: 'array', maxItems: 3, items: { oneOf: [
      ...variant('roll', { skill: SKILLS, target: ['area', ...ids('container', 'object', 'exit', 'person')] }),
      ...variant('open', { target: ids('container', 'exit') }),
      ...variant('take', { from: ids('container', 'offer') }),
      ...variant('give', { item: items, to: ids('person') }),
      ...variant('use', { item: items }),
      ...variant('travel', { to: ids('exit', 'place') }),
      ...variant('accept', { offer: ids('offer') }),
      ...variant('read', { target: ids('board') }),
      ...variant('reward', { quest: ids('quest') }),
      ...variant('resolve', { quest: ids('quest') }),
    ] } } },
    required: ['commands'], additionalProperties: false,
  };
}
/** The extractor's slots back to the game's commands: a roll is a check, a notice taken off a board is accepted. */
function fromExtract(s: Scenario, cs: Command[]): Command[] {
  const offers = new Set(s.here.filter(t => t.kind === 'offer').map(t => t.id));
  return cs.map((c): Command => c.cmd === 'roll' ? { ...c, cmd: 'check' } : c.cmd === 'take' && offers.has(c.from ?? '') ? { cmd: 'accept', offer: c.from! } : c);
}

// ── The single-pass snapshot ──
const SNAPSHOT = new URL(`./snapshot.one-pass.${MODEL.replace(/[^a-z0-9.-]+/gi, '_')}.json`, import.meta.url);
type Snapshot = Record<string, { fingerprint: string; runs: { commands: Command[]; ok: boolean; calls: Call[] }[] }>;
const fingerprint = (messages: Msg[]) => createHash('sha256').update(JSON.stringify({ MODEL, TEMPERATURE, RUNS, messages })).digest('hex');
function loadSnapshot(): Snapshot {
  const snap: Snapshot = existsSync(SNAPSHOT) ? JSON.parse(readFileSync(SNAPSHOT, 'utf-8')) as Snapshot : {};
  return snap;
}
/** SEED: runs from an earlier full run, taken for any line the snapshot lacks (the caller vouches the prompts match). */
function seedRuns(src: string): Snapshot[string]['runs'] | undefined {
  if (!process.env.SEED) return undefined;
  const rows = JSON.parse(readFileSync(new URL(process.env.SEED, import.meta.url), 'utf-8')) as { src: string; one: Snapshot[string]['runs'] }[];
  return rows.find(r => r.src === src)?.one;
}

// ── Run ──
type Method = 'one' | 'two' | 'prose';
type Run = { commands: Command[]; ok: boolean; calls: Call[]; intent?: 'act' | 'other'; conflicts?: string[] };
const LABEL: Record<Method, string> = { one: 'one pass   ', two: 'two pass   ', prose: 'prose first' };

async function main() {
  if (!/^https?:\/\/(localhost|127\.|192\.168\.|10\.)/.test(URL_)) throw new Error(`JEV_URL must be a local server, got ${URL_}`);
  castleBlack = (await loadDungeons('castle-black'))[0]!;
  await deleteCampaign(MARCHES);   // a killed run leaves its copy behind
  await copyAdventureToCampaign('the-bleeding-marches-of-karrath-and-ondrel', MARCHES, 'Compare');
  try { await run(); } finally { await deleteCampaign(MARCHES); }
}

async function run() {
  const all = process.env.SET === 'tuned' ? SCENARIOS : [...SCENARIOS, ...HELD_OUT];
  const scenarios = process.env.ONLY ? all.filter(s => s.src === process.env.ONLY) : all;
  console.log(`one pass vs two pass vs prose first — ${MODEL} at ${URL_}, temperature ${TEMPERATURE}, classifier reasoning ${CLASSIFY_REASONING}, ${RUNS} runs a scenario, interleaved, ${scenarios.length} scenarios\n`);
  const methods: Method[] = ['one', 'two', 'prose'];
  const snapshot = loadSnapshot();
  const results: ({ src: string; heldOut: boolean; said: string; expected: Command[]; dmDecides: boolean } & Record<Method, Run[]>)[] = [];
  const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const ms = (r: Run) => r.calls.reduce((a, c) => a + c.ms, 0), input = (r: Run) => r.calls.reduce((a, c) => a + c.input, 0);

  for (const s of scenarios) {
    const expect = reduce(s.expect), system = await dmSystem(s), log = chatLog(s);
    const history = buildChatMessages(log, 30);
    const dmMessages: Msg[] = [{ role: 'system', content: system }, ...history];
    // The light passes need only the scene and the last few lines — as text to read, not a conversation to join.
    const recent = log.slice(-7, -1).map(m => `${m.senderName}: ${m.text.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n');
    const classifierMessages: Msg[] = [
      { role: 'system', content: classifierPrompt(classifierScene(s)) },
      { role: 'user', content: `Recent chat:\n${recent}\n\nThe message to decide — ${s.speaker}: "${s.said}"` },
    ];
    const runs: Record<Method, Run[]> = { one: [], two: [], prose: [] };
    // Single pass from the snapshot when nothing about it has changed; scored again against today's expectation.
    const print = fingerprint(dmMessages), held = process.env.ONE === 'fresh' ? undefined
      : snapshot[s.src]?.fingerprint === print ? snapshot[s.src]!.runs : seedRuns(s.src);
    if (held) runs.one = held.map(r => ({ ...r, ok: reduce(tagsToCommands(r.calls[0]!.text, s)) === expect, commands: tagsToCommands(r.calls[0]!.text, s) }));
    for (let i = 0; i < RUNS; i++) {
      // One pass: the game today.
      if (!held) {
        const one = await call(dmMessages, 'medium');
        const oneCmds = tagsToCommands(one.text, s);
        runs.one.push({ commands: oneCmds, ok: reduce(oneCmds) === expect, calls: [one] });
      }

      // Two pass: classify, then narrate.
      const classify = await call(classifierMessages, CLASSIFY_REASONING, classifierSchema(classifierScene(s)));
      let answer: { intent?: string; commands?: Command[] } = { intent: 'other', commands: [] };
      try { answer = JSON.parse(classify.text) as typeof answer; } catch { /* unparseable: hand it to the DM */ }
      const { act, commands, note, question } = fromClassifier(classifierScene(s), answer);
      if (act) {
        const prose = await call([{ role: 'system', content: withGameResults(system, s.speaker, gameResults(s, commands)) }, ...history], 'medium');
        // The classifier owns everything the speaking player does this turn: the game ignores a narration tag for
        // the speaker's own action (a repeat, or the notice they pulled tagged as a picked-up item). Tags for
        // NPCs and the DM's own decisions apply. A dropped one that differs from the classifier is logged as a conflict.
        const done = new Set(commands.map(c => reduce([c])));
        const tagged = tagsToCommands(prose.text, s);
        const engine = [...commands, ...tagged.filter(c => DM_CMDS.has(c.cmd))];
        const conflicts = tagged.filter(c => !DM_CMDS.has(c.cmd) && !done.has(reduce([c]))).map(c => c.cmd);
        runs.two.push({ intent: 'act', commands: engine, ok: reduce(engine) === expect, calls: [classify, prose], conflicts });
      } else {
        // Handed back to the DM — with the classifier's note when it saw what the line is (reading the board).
        const prose = await call(note ? [{ role: 'system', content: withTurnNote(system, note) }, ...history] : dmMessages, 'medium');
        // A question never triggers a roll: the game drops one the narration tagged (session.ts does the same).
        const engine = tagsToCommands(prose.text, s).filter(c => !(question && c.cmd === 'check'));
        runs.two.push({ intent: 'other', commands: engine, ok: reduce(engine) === expect, calls: [classify, prose], conflicts: [] });
      }

      // Prose first: narrate without tags, then read the commands out of the narration.
      const narration = await call([{ role: 'system', content: narrateOnlySystem(system) }, ...history], 'medium');
      const extract = await call([
        { role: 'system', content: `${EXTRACT}\n\n${stateText(s)}` },
        { role: 'user', content: `Recent chat:\n${recent}\n\nThe player — ${s.speaker}: "${s.said}"\n\nThe game master's reply:\n${narration.text}` },
      ], CLASSIFY_REASONING, extractSchema(s));
      let extracted: Command[] = [];
      try { extracted = fromExtract(s, (JSON.parse(extract.text) as { commands: Command[] }).commands); } catch { /* unparseable: nothing */ }
      runs.prose.push({ commands: extracted, ok: reduce(extracted) === expect, calls: [narration, extract] });
    }

    const tally = (rs: Run[]) => [...rs.reduce((m, r) => m.set(reduce(r.commands), (m.get(reduce(r.commands)) ?? 0) + 1), new Map<string, number>())]
      .sort((a, b) => b[1] - a[1]).map(([o, n]) => `${n}× ${o}`).join('   ');
    snapshot[s.src] = { fingerprint: print, runs: runs.one.map(({ commands, ok, calls }) => ({ commands, ok, calls })) };
    writeFileSync(SNAPSHOT, JSON.stringify(snapshot, null, 2));
    console.log(`${s.heldOut ? '[held out] ' : ''}${s.src}  ${s.speaker}: "${s.said}"   expected ${expect}${s.dmDecides ? '  (the DM decides)' : ''}${held ? '  [single pass from snapshot]' : ''}`);
    for (const m of methods) {
      const rs = runs[m], hits = rs.filter(r => r.ok).length;
      const acts = rs.filter(r => r.intent === 'act').length, conflicted = rs.filter(r => r.conflicts?.length).length;
      const extra = m === 'two' ? ` act ${acts}/${RUNS}${conflicted ? `, narration re-tagged in ${conflicted}/${acts}` : ''},` : '';
      console.log(`  ${LABEL[m]}  ${hits}/${RUNS} ${extra} avg ${secs(avg(rs.map(ms)))}, in ${Math.round(avg(rs.map(input)))}   ${tally(rs)}`);
    }
    console.log('');
    results.push({ src: s.src, heldOut: !!s.heldOut, said: s.said, expected: s.expect, dmDecides: !!s.dmDecides, ...runs });
  }

  // On lines that should roll: narration that already says what was heard or found (a keyword count — approximate), or no text at all.
  const SETTLED = /\b(you (hear|catch|find|notice|see|spot|discover|sense|make out)|hears|finds|notices|no (traps?|sign|creatures?|sound|other)|nothing|silence|appears to be|free of)\b/i;
  const narration = (m: Method, r: Run) => (m === 'two' && r.intent === 'act' ? r.calls[1] : r.calls[m === 'prose' ? 0 : r.calls.length - 1])!.text.replace(/\[\[[^\]]*\]\]/g, '').trim();
  const rollLines = results.filter(r => r.expected.some(c => c.cmd === 'check'));
  const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
  const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.95)] ?? 0;
  const n = scenarios.length;
  for (const m of methods) {
    const passed = results.filter(r => r[m].filter(x => x.ok).length >= PASS_RUNS).length;
    const right = results.reduce((a, r) => a + r[m].filter(x => x.ok).length, 0);
    const neg = results.filter(r => !r.expected.length), negPassed = neg.filter(r => r[m].filter(x => x.ok).length >= PASS_RUNS).length;
    const all = results.flatMap(r => r[m]);
    const rolls = rollLines.flatMap(r => r[m]), settled = rolls.filter(r => SETTLED.test(narration(m, r))).length, empty = rolls.filter(r => !narration(m, r)).length;
    console.log(`${LABEL[m]}: ${passed}/${n} scenarios at ≥ ${PASS_RUNS}/${RUNS} (${right}/${n * RUNS} runs; negatives ${negPassed}/${neg.length}); median ${secs(med(all.map(ms)))}, p95 ${secs(p95(all.map(ms)))}, input ${Math.round(avg(all.map(input)))} a turn; on roll lines ${settled}/${rolls.length} settled before the roll, ${empty} empty`);
  }
  if (schemaMisses) console.log(`replies the server couldn't parse (counted as no answer): ${schemaMisses}`);
  writeFileSync(new URL(`./last-run.compare.${MODEL.replace(/[^a-z0-9.-]+/gi, '_')}.json`, import.meta.url), JSON.stringify(results, null, 2));
}

// Exports are read by the offline check — only run when executed directly.
if (import.meta.url === pathToFileURL(process.argv[1]!).href) main().catch(err => { console.error(err); process.exitCode = 1; });
