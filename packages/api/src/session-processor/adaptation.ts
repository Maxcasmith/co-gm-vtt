// The adaptation pass (docs/ADAPTIVE-DUNGEON.md) — the Playing VDM bending a dungeon when its story moves: a strand
// closed, a goal met, a story asset or force touched. Three focused model calls with the engine doing the
// bookkeeping between them, because a small model forgets and skips what it has to find for itself (tested on
// gpt-oss-20b, experiments/adaptive-dungeon):
//   1. TRACE — where each touched thing's nature now lives, and the one new truth.
//   2. The engine APPLIES the trace to the story (holders, forms, the new truth) so no later step can forget it, and
//      WALKS the links from what was touched to every force, asset, truth and thread they reach.
//   3. RIPPLE — one pointed question per reached node.
//   4. BEND (forced shape) — force intents and their acts, thread reframings, world commands. Never thread answers or
//      beats: 20b answered threads on "now possible" and wrote beats completed by the wrong events (a coffin's death).
//      The Director settles threads and posts beats each turn, reading the reframed ask.
// The engine resolves every name the model gives to real ids and runs the result through the Director's toolkit.
import { isOpenLine } from 'shared';
import type { Character, DirectorCommand, Dungeon, DungeonStory, DungeonQuestline, RecordedFact, StoryAsset, StoryForce } from 'shared';
import type { ChatMessage, StoryProviderAdapter } from '../providers/index.ts';
import { getWorldTimeSecs } from '../combat/runtime/environment.ts';
import { listCharacters, saveDungeon } from '../storage.ts';
import { roomAt } from '../dungeon/index.ts';
import { runDirectorCommands } from '../dungeon/toolkit.ts';
import { gate, pacingContext } from '../dungeon/pacing.ts';
import { describeFact } from './director.ts';
import { DETAIL_TEXT, NO_PRONOUNS } from './directorText.ts';
import { aiOnFor } from '../coGm/gate.ts';
import { withUsageTags } from '../usage.ts';
import { toSlug } from '../combat/dice.ts';
import { logDebug, logError } from '../logger.ts';

const S = (props: Record<string, object>) => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false });
const str = { type: 'string' };
const list = (items: object) => ({ type: 'array', items });

const LAYERS = `The story is layered:
- CORE: never changes.
- TRUTHS: how this world works, linked to each other, to forces and to assets. Play can make one come true, change it, or create a new one.
- FORCES: who wants what. Their wants persist; their plans change.
- ASSETS: things with a nature — what they ARE, not what they unlock. A thing transformed keeps its nature in its new form, wherever it now lives.
- THREADS: the questions the story asks. Each must be answered in the end; how is open.`;

const TRACE = `You are the Interpreter for a tabletop dungeon's game master. Something just happened. You decide NOTHING about what happens next — you only say where things now are.

${LAYERS}

For each asset or force (person) the new facts touched: what form or state is it in now, and where does its NATURE live now? Truly destroyed is rare. A thing melted, drunk, burned onto, absorbed or worn carries its nature into whatever or whoever took it in — a holy weapon drunk puts the holy light in the drinker; a heart-stone shattered frees what it held. For a person: where they are and what has changed for them — and if they died, what becomes of what they were to this story (a soul, a promise, a role someone else must now fill). "takenIntoBody": the player who took it into their own body or soul (drank, ate, absorbed, bonded with it) — never one who merely held, carried or broke it — else "". Then state the change ("change") as one new truth of this world, a full sentence in those terms — never an id. Use the ids given for subjects.`;
const TRACE_SCHEMA = S({ trace: list(S({ subject: str, now: str, natureLivesIn: str, takenIntoBody: str })), change: str });

const RIPPLE = `You are the Interpreter for a tabletop dungeon's game master. A change has happened in this world (below). For each numbered item, answer how THIS change touches it — through the link given. Be specific to this change; "none" only when it truly does not matter there. For a force: does it learn of this — seeing, hearing, sensing, being told, given where everyone is — and when? Then what it now wants. You decide nothing about events — only meaning.

${LAYERS}`;
const RIPPLE_SCHEMA = S({ ripples: list(S({ item: str, effect: str })) });

const BEND = `You are the Adaptation pass of a tabletop dungeon's game master. The Interpreter has worked out what changed; that is SETTLED — nothing you write may contradict it (if it says a thing's nature now lives in someone, the thing is not lost: it is in them). Now bend the dungeon to it. Never narrate to players.

${LAYERS}

Everything in "what just happened" is ALREADY done in the game — never repeat it (no DAMAGE for damage taken, no LEAVE for someone already gone).

Decide:
- FORCES: for each force that learns of this, its new intent AND the world command it acts with right now ("act"), naming a creature ON THE MAP and a real place. A force that would act but has no one to send, or hasn't learned of it yet: its intent, act "none". Never a filler command.
- THREADS: you never answer one — the game master settles them in play. Reframe one when the world changed what it means: the new question, in the new terms (a weapon drunk: "can the light in Gunthor's blood end the Count?"). Never leave one unanswerable.
- WORLD: every other change the game should carry out.
- MARK is for a change that now lives in a player's body or soul (a nature the Interpreter traced INTO them) — always MARK them then; never for an item they merely carry.
Commands — names exactly as listed, never invented ones:
  MOVE {who: force or creature, to: place} · SPAWN {who: a creature held back, where: place} · DOOR {where: place, state: open|closed|locked|sealed} · DETAIL {where: place, text: ${DETAIL_TEXT}} · STANCE {who, state: hostile|party|surrendered|fled} · LEAVE {who} · LOOT {where: place, text: what is left there} · DAMAGE {who: player, amount, type} · MARK {who: player, name, effect: exactly what it does in play — who, when, a die, (dis)advantage or damage type} · RECORD {text: what the story must remember} · none
Be proportionate. Keep the dungeon playable — no instant death, no dead ends. Prefer consequences that open choices to ones that only punish.
${NO_PRONOUNS}`;
const CMD = S({ cmd: { enum: ['MOVE', 'SPAWN', 'DOOR', 'DETAIL', 'STANCE', 'LEAVE', 'LOOT', 'DAMAGE', 'MARK', 'RECORD', 'none'] }, who: str, where: str, to: str, state: str, text: str, name: str, effect: str, amount: { type: 'number' }, type: str });
const BEND_SCHEMA = S({
  forces: list(S({ id: str, intent: str, act: CMD })),
  threads: list(S({ id: str, change: { enum: ['reframed', 'unchanged'] }, text: str })),
  world: list(CMD),
  summary: str,
});

const askOf = (t: DungeonQuestline) => t.ask ?? t.name;
const marksOf = (c: Character) => c.marks?.length ? ` — bears ${c.marks.map(m => `${m.name} (${m.effect})`).join('; ')}` : '';

/** The story as the passes read it. */
export function storyText(d: Dungeon, story: DungeonStory, party: Character[]): string {
  const threads = d.questlines ?? [];
  return [
    `CORE: ${story.core}`,
    `TRUTHS:\n${story.truths.map(t => `- ${t.id}${t.known ? '' : ' (party does not know)'}: ${t.statement} [links: ${t.links.join(', ')}]`).join('\n')}`,
    `FORCES:\n${story.forces.map(f => `- ${f.id} — ${f.name} (${f.where}): wants ${f.wants}; acts ${f.acts}${f.intent ? `; NOW: ${f.intent}` : ''}`).join('\n')}`,
    `ASSETS:\n${story.assets.map(a => `- ${a.id} — ${a.name}: ${a.nature}${a.holder ? ` [now: ${a.form ? `${a.form}, ` : ''}in ${a.holder}]` : ''}`).join('\n')}`,
    `THREADS:\n${threads.map(t => `- ${t.id} [${isOpenLine(t) ? 'open' : `answered: ${t.outcome}`}]: ${askOf(t)} — ${t.stakes}`).join('\n')}`,
    `PLACES: ${d.rooms.map(r => r.name).join(', ')}`,
    `ON THE MAP (who is where — the only creatures a force can move or send): ${onMap(d).join('; ') || 'nobody'}`,
    `HELD BACK (not on the map yet): ${(d.pendingSpawns ?? []).map(p => p.statBlock.name).join(', ') || 'nobody'}`,
    `THE PARTY: ${party.map(c => { const at = d.positions?.[c.name]; const r = at && roomAt(d, at.gx, at.gy); return `${c.name}${r ? ` (in ${r.name})` : ''}${marksOf(c)}`; }).join('; ')}`,
  ].join('\n\n');
}

const factLine = (d: Dungeon, f: RecordedFact) => {
  const name = (id: string) => d.rooms.find(r => r.id === id)?.name ?? d.entities.find(e => e.id === id)?.name ?? d.pendingSpawns?.find(p => p.statBlock.id === id)?.statBlock.name ?? id;
  return `- ${describeFact(f, name)}${f.account ? `\n  how: ${f.account}` : ''}`;
};

/** Living creatures by room ("Pale Attendant ×2 (Upper Gallery)") — without them a force's reaction had nobody real to
 * send ("MOVE attendants to various chambers" was dropped). */
function onMap(d: Dungeon): string[] {
  const dead = new Set((d.facts ?? []).flatMap(f => f.kind === 'creature_dead' ? [f.entityId] : []));
  const counts = new Map<string, number>();
  for (const e of d.entities) {
    if (e.type !== 'creature' || dead.has(e.id)) continue;
    const key = `${e.name} (${roomAt(d, e.x, e.y)?.name ?? 'somewhere'})`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([k, n]) => n > 1 ? k.replace(' (', ` ×${n} (`) : k);
}

/** Whichever asset or force a model named — by id or by name. */
function subjectOf(story: DungeonStory, named?: string): StoryAsset | StoryForce | undefined {
  const key = norm(named);
  return key ? [...story.assets, ...story.forces].find(x => x.id === named?.trim() || norm(x.name) === key) : undefined;
}

/** Names as models write them: 20b spells "Sun-Silvered" with a non-breaking hyphen (U+2011) and adds or drops "the". */
const norm = (s?: string) => (s ?? '').normalize('NFKC').toLowerCase().replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/^the /, '').trim();

/** The engine's walk: from each touched subject (and the new truth's links) to its truths, and from those to every
 * force, asset, truth and thread they reach — each with the path that reached it. */
export function walk(d: Dungeon, story: DungeonStory, touched: string[], newTruthLinks: string[] = []): { id: string; what: string; via: string }[] {
  const subjects = [...story.assets, ...story.forces].filter(x => touched.includes(x.id));
  const truthIds = new Set([...subjects.flatMap(x => x.truths), ...newTruthLinks.filter(id => story.truths.some(t => t.id === id))]);
  const out = new Map<string, { id: string; what: string; via: string }>();
  const describe = (id: string): string | undefined => {
    const f = story.forces.find(x => x.id === id); if (f) return `force — ${f.name}: wants ${f.wants}; acts ${f.acts}`;
    const a = story.assets.find(x => x.id === id); if (a) return `asset — ${a.name}: ${a.nature}`;
    const t = story.truths.find(x => x.id === id); if (t) return `truth — ${t.statement}`;
    return undefined;
  };
  for (const t of story.truths.filter(x => truthIds.has(x.id))) {
    for (const id of t.links) { const what = describe(id); if (what && !touched.includes(id)) out.set(id, { id, what, via: `${t.id}: ${t.statement}` }); }
    for (const th of (d.questlines ?? []).filter(x => isOpenLine(x) && x.truths?.includes(t.id))) out.set(th.id, { id: th.id, what: `thread — ${askOf(th)} (${th.stakes})`, via: `${t.id}: ${t.statement}` });
  }
  // Every force gets asked, linked or not: whether they'd learn of it is the question. Linked-only walking never asked
  // the Count about his tithe being killed in his own cellar (her truth links the ledger, not him).
  for (const f of story.forces) if (!touched.includes(f.id) && !out.has(f.id)) out.set(f.id, { id: f.id, what: describe(f.id)!, via: `a force in this place (${f.where}) — would they learn of it, how and when?` });
  return [...out.values()];
}

type Cmd = { cmd: string; who?: string; where?: string; to?: string; state?: string; text?: string; name?: string; effect?: string; amount?: number; type?: string; light?: string; air?: string };

/** The bend's commands → the Director's toolkit, every name resolved to a real id here (never trusted to a model). */
export function toToolkit(d: Dungeon, story: DungeonStory, party: Character[], cmds: Cmd[]): DirectorCommand[] {
  const lower = norm;
  const room = (name?: string) => d.rooms.find(r => lower(r.name) === lower(name)) ?? d.rooms.find(r => lower(name).includes(lower(r.name)) && lower(r.name).length > 3);
  // "Pale Attendant 2" / "Pale Attendant #1" is one of the Pale Attendants — each named one is a different body.
  const used = new Set<string>();
  const creature = (named?: string) => {
    const name = named?.replace(/\s*#?\d+$/, '');
    const force = story.forces.find(f => lower(f.name) === lower(name) || f.id === name);
    const all = d.entities.filter(e => e.type === 'creature' && (e.id === force?.entityId || lower(e.name) === lower(name) || (!!force && lower(e.name).includes(lower(force.name).replace(/^the /, '').replace(/s$/, '')))));
    const e = all.find(x => !used.has(x.id)) ?? all[0];
    if (e) used.add(e.id);
    return e;
  };
  const player = (name?: string) => party.find(c => lower(c.name) === lower(name))?.name;
  const out: DirectorCommand[] = [];
  for (const c of cmds) {
    const r = room(c.where ?? c.to);
    switch (c.cmd) {
      case 'MOVE': { const e = creature(c.who); const to = room(c.to ?? c.where); if (e && to) out.push({ cmd: 'MOVE', entityId: e.id, roomId: to.id }); break; }
      case 'SPAWN': {
        const held = d.pendingSpawns?.find(p => lower(p.statBlock.name) === lower(c.who) || lower(c.who).includes(lower(p.statBlock.name)));
        if (held && r) out.push({ cmd: 'SPAWN', roomId: r.id, held: held.statBlock.id }); break;
      }
      case 'DOOR': {
        const door = r && d.entities.find(e => e.type === 'door' && [roomAt(d, e.x - 1, e.y), roomAt(d, e.x + 1, e.y), roomAt(d, e.x, e.y - 1), roomAt(d, e.x, e.y + 1), roomAt(d, e.x, e.y)].some(x => x?.id === r.id));
        const state = (['open', 'closed', 'locked', 'sealed'] as const).find(s => s === c.state);
        if (door && state) out.push({ cmd: 'DOOR', doorId: door.id, state }); break;
      }
      case 'DETAIL': if (r && c.text) out.push({ cmd: 'DETAIL', roomId: r.id, text: c.text }); break;
      case 'STANCE': {
        const e = creature(c.who); const stance = (['hostile', 'party', 'surrendered', 'fled'] as const).find(s => s === c.state);
        if (e && stance) out.push({ cmd: 'STANCE', entityId: e.id, stance }); break;
      }
      case 'LEAVE': { const e = creature(c.who); if (e) out.push({ cmd: 'LEAVE', entityId: e.id }); break; }
      case 'LOOT': if (r && c.text) out.push({ cmd: 'LOOT', roomId: r.id, name: c.text.split(/[,.;]/)[0]!.slice(0, 60), contents: [c.text] }); break;
      case 'DAMAGE': { const who = player(c.who); if (who && c.amount) out.push({ cmd: 'DAMAGE', who, amount: c.amount, type: c.type ?? '' }); break; }
      case 'MARK': { const who = player(c.who); if (who && c.name && c.effect) out.push({ cmd: 'MARK', who, name: c.name, effect: c.effect }); break; }
      case 'RECORD': if (c.text) out.push({ cmd: 'RECORD', text: c.text, involves: [c.who ?? ''].filter(Boolean) }); break;
      // A setback's own (dungeon/story.ts): the same rooms, played another way.
      case 'ROOM': {
        const light = (['dark', 'dim', 'bright'] as const).find(s => s === c.light), air = (['fog', 'embers', 'motes', 'clear'] as const).find(s => s === c.air);
        if (r && (light || air)) out.push({ cmd: 'ROOM', roomId: r.id, ...(light ? { light } : {}), ...(air ? { air } : {}) }); break;
      }
      case 'EXIT': if (r) out.push({ cmd: 'EXIT', roomId: r.id, how: c.text ?? '' }); break;
    }
  }
  return out;
}

async function ask<T>(provider: StoryProviderAdapter, cid: string, step: string, system: string, user: string, schema: object): Promise<T> {
  const messages: ChatMessage[] = [{ role: 'user', content: user }];
  const raw = await withUsageTags({ campaign: cid, kind: `adaptation-${step}` }, () => provider.chat(system, messages, { name: step, schema }));
  return JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as T;
}

export interface Adaptation { lines: string[]; summary: string; commands: DirectorCommand[] }

/**
 * Bends `dungeon` to `cause` (what moved the story) and the facts behind it. Mutates its story (holders, the new
 * truth, force intents, the change log) and threads (reframed asks), runs the world commands through the toolkit
 * — reframed threads as a new ask — and returns the narrator's lines.
 */
export async function adaptDungeon(cid: string, dungeon: Dungeon, cause: string, facts: RecordedFact[], provider: StoryProviderAdapter): Promise<Adaptation> {
  const story = dungeon.story;
  if (!story || !aiOnFor(cid, 'dungeonAdaptation')) return { lines: [], summary: '', commands: [] };
  const party = await listCharacters(cid);
  const situation = `${storyText(dungeon, story, party)}\n\nWHAT JUST HAPPENED (${cause}):\n${facts.map(f => factLine(dungeon, f)).join('\n')}`;
  try {
    // 1. Trace.
    const traced = await ask<{ trace: { subject: string; now: string; natureLivesIn: string; takenIntoBody?: string }[]; change: string }>(provider, cid, 'trace', TRACE, situation, TRACE_SCHEMA);
    // 2. Apply it — holders and forms on the story, the new truth — so no later step can reason the change away.
    const touched: string[] = [];
    const moves: DirectorCommand[] = [];
    for (const t of traced.trace ?? []) {
      const subject = subjectOf(story, t.subject);
      if (!subject) continue;
      touched.push(subject.id);
      if ('nature' in subject) { subject.holder = t.natureLivesIn; subject.form = t.now; continue; }
      // A force's "now" is prose ("vulnerable, rising"); it only moves when that prose names a real room.
      const room = dungeon.rooms.filter(r => t.now.toLowerCase().includes(r.name.toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0];
      if (room) subject.where = room.name;
      // The story says they're elsewhere now — so is their token (the daughter sent running stood still otherwise).
      const e = room && dungeon.entities.find(x => x.id === subject.entityId);
      if (e && room && roomAt(dungeon, e.x, e.y)?.id !== room.id) moves.push({ cmd: 'MOVE', entityId: e.id, roomId: room.id });
    }
    const truthId = toSlug(traced.change ?? '').slice(0, 48) || `change-${story.truths.length + 1}`;
    if (traced.change && !story.truths.some(t => t.id === truthId)) {
      const holders = (traced.trace ?? []).flatMap(t => subjectOf(story, t.natureLivesIn)?.id ?? []);
      const links = [...new Set([...touched, ...holders, ...story.truths.filter(t => touched.some(id => t.links.includes(id))).map(t => t.id)])];
      story.truths.push({ id: truthId, statement: traced.change, links, known: true, fromPlay: true });
    }
    // 3. Walk, then ripple — pointed questions the engine built.
    const nodes = walk(dungeon, story, touched, story.truths.find(t => t.id === truthId)?.links);
    const rippled = nodes.length ? await ask<{ ripples: { item: string; effect: string }[] }>(provider, cid, 'ripple', RIPPLE,
      `${storyText(dungeon, story, party)}\n\nTHE CHANGE: ${traced.change}\nTRACE: ${JSON.stringify(traced.trace)}\n\nITEMS:\n${nodes.map((n, i) => `${i + 1}. ${n.id} — ${n.what}\n   linked through: ${n.via}`).join('\n')}`,
      RIPPLE_SCHEMA) : { ripples: [] };
    const ripples = (rippled.ripples ?? []).map(r => ({ to: nodes[Number(r.item) - 1]?.id ?? r.item, effect: r.effect }))
      .filter(r => !/^none\b/i.test(r.effect.trim()));
    // 4. Bend.
    const bent = await ask<{ forces: { id: string; intent: string; act: Cmd }[]; threads: { id: string; change: string; text: string }[]; world: Cmd[]; summary: string }>(
      provider, cid, 'bend', BEND, `${situation}\n\nTHE INTERPRETER'S FINDINGS (settled):\n${JSON.stringify({ trace: traced.trace, change: traced.change, ripples })}`, BEND_SCHEMA);

    const commands: DirectorCommand[] = [...moves];
    for (const f of bent.forces ?? []) {
      const force = story.forces.find(x => x.id === f.id) ?? subjectOf(story, f.id);
      if (force && !('nature' in force) && f.intent) force.intent = f.intent;
    }
    // A force leaves the story only through play (the Director, a fight): the pendant run had the daughter "flee" off
    // the map mid-rescue. Moving them stays allowed.
    // Nor does anyone join the party here — everyone joins through the rules (recruit.ts): 20b turned an attendant
    // to the party's side because the mace was drunk.
    const removesForce = (c: DirectorCommand) => (c.cmd === 'LEAVE' || (c.cmd === 'STANCE' && c.stance === 'fled')) && story.forces.some(f => f.entityId === c.entityId);
    // A mark is for something that happened TO a player — named in a happening, or a thing gone into them — never for
    // carrying one (20b marked Gunthor 2 runs in 3 for picking the mace up). "Into them" is the trace's explicit answer,
    // not a name in its prose: "nature in: Cress's hands → bier" once marked Cress for breaking the pendant.
    const gone = facts.flatMap(f => f.kind === 'item_gone' ? [assetFor(story, f.item)] : []);
    // 20b leaves takenIntoBody empty 2 runs in 3, so the prose counts too — but only for a player a happening also names.
    const happenedTo = new Set(party.filter(c => facts.some(f => f.kind === 'happened' && (f.involves.includes(c.name) || named(c.name, f.text)))).map(c => c.name));
    const into = (t: { subject: string; natureLivesIn: string; takenIntoBody?: string }) => {
      const a = subjectOf(story, t.subject);
      if (!a || !('nature' in a) || !gone.includes(a)) return undefined;
      return party.find(c => (t.takenIntoBody && named(c.name, t.takenIntoBody)) || (happenedTo.has(c.name) && named(c.name, t.natureLivesIn)));
    };
    const changed = new Set(happenedTo);
    for (const t of traced.trace ?? []) { const who = into(t); if (who) changed.add(who.name); }
    const seen = new Set(moves.map(c => JSON.stringify(c)));
    for (const c of toToolkit(dungeon, story, party, [...(bent.forces ?? []).map(f => f.act).filter(a => a && a.cmd !== 'none'), ...(bent.world ?? [])])) {
      const key = JSON.stringify(c);
      if (removesForce(c) || (c.cmd === 'STANCE' && c.stance === 'party') || (c.cmd === 'MARK' && !changed.has(c.who)) || seen.has(key)) continue;
      seen.add(key);
      commands.push(c);
    }
    // A thing gone that the trace put INTO a player (drunk, absorbed, burned onto them) marks them — 20b traced the
    // mace into "Gunthor's veins" and still never wrote the MARK.
    for (const t of traced.trace ?? []) {
      const who = into(t);
      const asset = subjectOf(story, t.subject) as StoryAsset;
      if (who && !commands.some(c => c.cmd === 'MARK' && c.who === who.name)) commands.push({ cmd: 'MARK', who: who.name, name: `${asset.name}, within`, effect: asset.nature });
    }
    for (const t of bent.threads ?? []) {
      const thread = dungeon.questlines?.find(x => x.id === t.id && isOpenLine(x));
      if (!thread || !t.text?.trim()) continue;
      if (t.change === 'reframed') thread.ask = t.text;
    }
    story.changes.push({ at: await getWorldTimeSecs(cid), cause, summary: bent.summary ?? traced.change ?? '' });
    await saveDungeon(cid, dungeon);
    logDebug(`[adaptation] ${dungeon.name} (${cause}): change "${traced.change}"; ripples ${ripples.map(r => r.to).join(', ') || '—'}; commands ${JSON.stringify(commands)}`);
    // The same pacing as the Director's (dungeon/pacing.ts): the story bending may not bring a fight the gate
    // wouldn't — Castle Black test 2 had it walk the Archivist into the party's room.
    const { kept, refused } = gate(dungeon, commands, await pacingContext(cid, dungeon));
    for (const r of refused) logDebug(`[pacing] ${dungeon.name} (adaptation): refused ${r.cmd.cmd} — ${r.why}`);
    // The change log says what didn't happen too: the Director read "the attendant has stopped at the threshold"
    // and recorded it as fact, though that MOVE was refused (Castle Black test 3).
    const change = story.changes.at(-1);
    if (change && refused.length) change.summary += ` (Not carried out: ${refused.map(r => `${r.cmd.cmd} — ${r.why}`).join('; ')}.)`;
    const lines = await runDirectorCommands(cid, dungeon, kept, provider);
    return { lines, summary: bent.summary ?? '', commands: kept };
  } catch (err) {
    logError('adaptation:adaptDungeon', err);
    return { lines: [], summary: '', commands: [] };
  }
}

const named = (name: string, text: string) => new RegExp(`\\b${name.replace(/[^\w ]/g, '.')}\\b`, 'i').test(text);

/** The story asset an item is, by significant words both ways: "Silvered Mace Etched with a Rising Sun" is the asset
 * "Sun-Silvered Mace". */
function assetFor(story: DungeonStory, item: string): StoryAsset | undefined {
  const words = (s: string): string[] => s.toLowerCase().match(/[a-z]{4,}/g) ?? [];
  return story.assets.find(a => { const w = words(a.name); return w.length > 0 && w.every(x => words(item).includes(x)); });
}

/** Facts that move the story enough to adapt: a story asset taken, lost or transformed; a force killed, gone, won
 * over or turned; a milestone met; something the Director recorded. */
export function isPivotal(story: DungeonStory | undefined, f: RecordedFact): boolean {
  if (!story) return false;
  const forceEntity = (id: string) => story.forces.some(x => x.entityId === id) || story.assets.some(x => x.entityId === id);
  switch (f.kind) {
    case 'item_held': case 'item_gone': return !!assetFor(story, f.item);
    case 'creature_dead': case 'npc_left': case 'npc_joined': case 'creature_stance': return forceEntity(f.entityId);
    case 'goal_met': case 'happened': return true;
    default: return false;
  }
}
