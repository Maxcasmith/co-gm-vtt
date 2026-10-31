// The Director (Playing VDM, its own pass — docs/DUNGEON-TOOLKIT.md): reads a dungeon's hidden threads and what has
// just happened, and answers with toolkit commands — how the dungeon reacts, the next beat of a thread's story, a
// thread's end. It never narrates; its world changes reach the narrator as "The world reacted" (prompts.ts), so the
// table hears one reply. It runs on a dungeon player turn that recorded facts or wasn't a plain roll or question, and
// on its own after an engine event (session.ts). Things are named by short refs (r3, c4) that map back to real ids.
import type { ChatPayload, DirectorCommand, Dungeon, DungeonEntity, DungeonPhase, EnemyStatBlock, FactCondition, Quest, RecordedFact } from 'shared';
import { PICKABLE_ROLES, CREATURE_SIZES, CREATURE_TYPES, CONDITIONS, bypassQuestions } from 'shared';
import { SILVER_BULLETS_ON } from '../dungeon/puzzleBypass.ts';
import type { ChatMessage, StoryProviderAdapter } from '../providers/index.ts';
import { loadPartyAllies, readQuests, VISIBLE_QUEST_STATUSES } from '../storage.ts';
import { roomAt } from '../dungeon/index.ts';
import { runDirectorCommands } from '../dungeon/toolkit.ts';
import { puzzleLines } from '../dungeon/puzzle.ts';
import { gate, locks, pacingContext, pacingLine, type GateContext } from '../dungeon/pacing.ts';
import { isPartySide, onPartySide } from '../dungeon/narrateEvents.ts';
import { holdingTalker, hostilityOf, HOSTILITY_MAX } from '../dungeon/hostility.ts';
import { feelingsOf } from './npcMemory.ts';
import { toSlug } from '../combat/dice.ts';
import { withUsageTags } from '../usage.ts';
import { getWorldTimeSecs } from '../combat/runtime/environment.ts';
import { logDebug, logError } from '../logger.ts';
import { CLEAR_PROSE } from '../clearProse.ts';
import { phaseOf } from '@/dungeon/phase.ts';
import { toldBy } from '@/dungeon/facts.ts';

// What a ref'd thing is, by its prefix — the schema offers each command only the kinds it acts on.
const PREFIX: Partial<Record<DungeonEntity['type'], string>> = { creature: 'c', loot: 'l', trap: 't', door: 'd', object: 'o' };

export interface DirectorScene {
  text: string;
  /** ref → real id (rooms, entities, held creatures) — every id the Director may name. */
  ids: Map<string, string>;
  refsOf: { room: string[]; creature: string[]; loot: string[]; trap: string[]; door: string[]; object: string[]; held: string[]; ally: string[]; any: string[] };
  players: string[];
  threads: string[];
  milestones: string[];
  beats: string[];
}

export const describeFact = (f: RecordedFact, name: (id: string) => string): string => {
  switch (f.kind) {
    case 'room_entered': return `${f.by} entered ${name(f.roomId)}`;
    case 'room_searched': return `${f.by} searched ${name(f.roomId)}`;
    case 'entity_discovered': return `${name(f.entityId)} was discovered`;
    case 'loot_taken': return `${f.by} took everything from ${name(f.lootId)}`;
    case 'item_held': return `${f.by} now carries ${f.item}`;
    case 'item_gone': return `${f.item} left ${f.from}'s hands (used, destroyed or given — see the chat)`;
    case 'creature_dead': return `${name(f.entityId)} died${f.boss ? ' (the boss)' : ''}`;
    case 'creature_stance': return `${name(f.entityId)} is now ${f.stance}`;
    case 'npc_joined': return `${name(f.entityId)} joined the party (${f.owner}'s ally)`;
    case 'npc_left': return `${name(f.entityId)} left the dungeon`;
    case 'trap_sprung': return `${f.by} sprang ${name(f.trapId)}${f.saved === undefined ? '' : f.saved ? ' (saved)' : ' (failed the save)'}`;
    case 'door_state': return `${name(f.doorId)} is now ${f.state}`;
    case 'room_changed': return `in ${name(f.roomId)}: ${f.detail}`;
    case 'player_dead': return `${f.name} died`;
    case 'party_exit': return `${f.by}'s group left the dungeon`;
    case 'lead_told': return `lead ${f.leadId} was told to the party`;
    case 'milestone': return `milestone ${f.threadId}/${f.milestoneId} judged met (${f.evidence})`;
    case 'happened': return f.text;
  }
};

function describeCondition(c: FactCondition, name: (id: string) => string): string {
  if ('all' in c) return c.all.map(x => describeCondition(x, name)).join(' AND ');
  if ('any' in c) return c.any.map(x => describeCondition(x, name)).join(' OR ');
  const fields = Object.entries(c).filter(([k]) => k !== 'fact').map(([k, v]) => `${k}=${typeof v === 'string' ? name(v) : String(v)}`);
  return `${c.fact}${fields.length ? ` (${fields.join(', ')})` : ''}`;
}

/** The scene the Director reads: where everyone is, what is where, what is held back, every thread (hidden ones
 * too), the open beats, what happened since its last run, and the last few chat lines. */
/** The climax or resolution as written (dungeon/climax.ts), while its phase lasts. */
function climaxLine(d: Dungeon): string {
  const phase = phaseOf(d), draft = d.climax?.drafts.at(-1);
  if (phase === 'climax' && draft) return `THE CLIMAX, as written for this story: ${draft.concept}`;
  if (phase === 'reward') { const r = d.climax?.compiled?.resolution ?? draft?.resolution; return r ? `THE RESOLUTION, as written for this story — settle the threads by it: ${r}` : ''; }
  return '';
}

export function buildDirectorScene(dungeon: Dungeon, players: string[], beats: Quest[], newFacts: RecordedFact[], chat: ChatPayload[], allies: EnemyStatBlock[] = [], talkingWith?: string, feelings: Record<string, number> = {}): DirectorScene {
  const ids = new Map<string, string>();
  const refOf = new Map<string, string>();
  const refsOf: DirectorScene['refsOf'] = { room: [], creature: [], loot: [], trap: [], door: [], object: [], held: [], ally: [], any: [] };
  const add = (prefix: string, id: string, kind: keyof DirectorScene['refsOf']) => {
    const ref = `${prefix}${refsOf[kind].length + 1}`;
    ids.set(ref, id); refOf.set(id, ref); refsOf[kind].push(ref); if (kind !== 'room') refsOf.any.push(ref);
    return ref;
  };
  dungeon.rooms.forEach(r => add('r', r.id, 'room'));
  // Decorative props are scenery, not story — only something set down to block a way is the Director's.
  const things = dungeon.entities.filter(e => e.type !== 'stairs' && (e.type !== 'object' || e.cover === 'total' && !e.spriteSrc));
  for (const e of things) add(PREFIX[e.type] ?? 'e', e.id, e.type as keyof DirectorScene['refsOf']);
  for (const p of dungeon.pendingSpawns ?? []) add('h', p.statBlock.id, 'held');
  for (const a of allies) add('a', a.id, 'ally');

  const entityName = new Map<string, string>([...dungeon.rooms.map(r => [r.id, r.name] as const), ...dungeon.entities.map(e => [e.id, e.name] as const), ...(dungeon.pendingSpawns ?? []).map(p => [p.statBlock.id, p.statBlock.name] as const), ...allies.map(a => [a.id, a.name] as const)]);
  const name = (id: string) => refOf.has(id) ? `${entityName.get(id) ?? id} [${refOf.get(id)}]` : id;

  const party = players.map(p => { const pos = dungeon.positions?.[p]; const room = pos && roomAt(dungeon, pos.gx, pos.gy); return `${p} (in ${room ? name(room.id) : 'a passage'})`; });
  const byRoom = dungeon.rooms.map(room => {
    const here = things.filter(e => roomAt(dungeon, e.x, e.y)?.id === room.id).map(e => {
      const bits = [e.type, e.discovered ? 'seen' : 'not yet found'];
      if (e.type === 'door') bits.push(e.doorState ?? 'closed');
      if (e.type === 'creature') bits.push(e.surrendered ? 'surrendered' : isPartySide(e.statBlock?.side) ? "on the party's side" : 'hostile');
      if (e.type === 'loot') bits.push(e.contents?.length ? `holds: ${e.contents.join('; ')}` : 'empty');
      return `${e.name} [${refOf.get(e.id)}] — ${bits.join(', ')}`;
    });
    return here.length ? `${name(room.id)}: ${here.join(' | ')}` : `${name(room.id)}`;
  });
  const held = (dungeon.pendingSpawns ?? []).map(p => `${p.statBlock.name} [${refOf.get(p.statBlock.id)}] — waits in ${name(p.roomId)}${p.milestoneId ? `, comes on its own when milestone ${p.milestoneId} is met` : ''}`);

  const threads = (dungeon.threads ?? []).map(t => [
    `- ${t.id} "${t.name}" — ${t.status === 'resolved' ? `RESOLVED: ${t.outcome}` : t.revealed ? 'open, known to the party' : 'open, HIDDEN from the party'}`,
    `  premise: ${t.premise}`,
    `  stakes: ${t.stakes}`,
    ...(t.ask && t.status === 'open' ? [`  the story now asks: ${t.ask} (play changed it — beats follow this)`] : []),
    ...t.milestones.map(m => m.lost ? `  [✗] ${m.id}: ${m.description} — NO LONGER POSSIBLE: ${m.lost.why}` : `  [${m.hitAt !== undefined ? 'x' : ' '}] ${m.id}: ${m.description}${m.condition ? ` (engine: ${describeCondition(m.condition, name)})` : ' (judged — you mark it)'}`),
    ...(t.leads ?? []).map(l => {
      const teller = toldBy(dungeon, l);
      const state = l.hitAt !== undefined ? '(found — in the quest log)' : teller ? `[${l.id}] (${teller} knows this — not told yet; LEAD it once the chat shows ${teller} telling the party)` : `(not found yet: ${describeCondition(l.condition, name)})`;
      return `  lead ${state}: ${l.note}`;
    }),
    ...(t.status === 'open' && t.milestones.some(m => m.lost) && !t.milestones.some(m => m.hitAt === undefined && !m.lost) ? ['  NOTHING LEFT TO REACH — settle this thread now (rule 5)'] : []),
    ...beats.filter(b => b.threadId === t.id && b.status === 'open').map(b => `  open beat [${b.id}] "${b.name}" — completes on ${b.condition ? describeCondition(b.condition, name) : 'nothing (no condition)'}`),
  ].join('\n'));

  const story = dungeon.story;
  const text = [
    `Dungeon: ${dungeon.name}`,
    story ? `The story beneath it (the Adaptation pass bends it; keep your reactions true to it):\nCORE: ${story.core}\nFORCES NOW: ${story.forces.map(f => `${f.name} — ${f.intent ?? f.acts}`).join(' | ')}\nTHINGS THAT MATTER: ${story.assets.map(a => `${a.name}${a.holder ? ` (now ${a.form ? `${a.form}, ` : ''}in ${a.holder})` : ''}`).join(' | ')}${story.changes.length ? `\nHOW IT HAS BENT: ${story.changes.slice(-3).map(c => c.summary).join(' | ')}` : ''}` : '',
    climaxLine(dungeon),
    `Party: ${party.join('; ') || 'nobody inside'}`,
    allies.length ? `Allies travelling with the party (off the map, in its fights): ${allies.map(a => `${a.name} [${refOf.get(a.id)}]`).join(', ')}` : '',
    talkingWith ? conversationLine(dungeon, talkingWith, feelings, refOf) : '',
    `Rooms and what is in them:\n${byRoom.map(l => `- ${l}`).join('\n')}`,
    held.length ? `Held back, not on the map yet:\n${held.map(l => `- ${l}`).join('\n')}` : '',
    `Threads:\n${threads.join('\n')}`,
    puzzleLines(dungeon),
    `What just happened:\n${newFacts.map(f => `- ${describeFact(f, name)}`).join('\n') || '- (nothing the engine saw — read the chat)'}`,
    `Recent chat:\n${chat.slice(-8).map(m => `${m.senderName}: ${m.text.replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').slice(0, 300)}`).join('\n')}`,
  ].filter(Boolean).join('\n\n');

  const allThreads = (dungeon.threads ?? []).filter(t => t.status === 'open');
  return {
    text, ids, refsOf, players,
    threads: allThreads.map(t => t.id),
    milestones: allThreads.flatMap(t => t.milestones.filter(m => m.hitAt === undefined && !m.condition).map(m => m.id)),
    beats: beats.filter(b => b.status === 'open').map(b => b.id),
  };
}

/** The game state the Director is acting in — each has its own toolkit (docs/DUNGEON-TOOLKIT.md). */
/** Who the group is talking with, as the Director needs them: whose side they're on, whether they're holding to talk
 * (`meets: "talks"` — not hostile until turned), and how they feel about each character. */
function conversationLine(dungeon: Dungeon, talkingWith: string, feelings: Record<string, number>, refOf: Map<string, string>): string {
  const e = dungeon.entities.find(x => x.type === 'creature' && x.name.toLowerCase() === talkingWith.trim().toLowerCase());
  const status = !e ? '' : onPartySide(e) ? ' — on the party\'s side' : hostilityOf(dungeon, e) < HOSTILITY_MAX ? ` [${refOf.get(e.id)}] — NOT on the party's side, holding to talk (hostility ${hostilityOf(dungeon, e)} of 20): whether they attack is the game's, never yours` : ` [${refOf.get(e.id)}] — hostile`;
  const felt = Object.entries(feelings).map(([n, s]) => `${n} ${s}`).join(', ');
  return `The group is in a conversation with ${talkingWith}${status}.${felt ? `\nHow ${talkingWith} feels about each of them (0 wants them dead · 50 neutral · 100 devoted): ${felt}` : ''}`;
}

export type DirectorState = 'explore' | 'conversation';

const STORY = ['MILESTONE', 'LEAD', 'MILESTONE_LOST', 'MILESTONE_ADD', 'BEAT', 'THREAD_RESOLVE', 'RECORD'] as const;
/** Which commands each state may use. A conversation is about people: who joins, who leaves, what is handed over. */
export const TOOLKITS: Record<DirectorState, ReadonlySet<DirectorCommand['cmd']>> = {
  explore: new Set(['DOOR', 'SPAWN', 'MOVE', 'STANCE', 'LEAVE', 'REVEAL', 'LOOT', 'TRAP', 'DISARM', 'BLOCK', 'CLEAR', 'DETAIL', 'PARTY_LEAVE', 'DAMAGE', 'CONDITION', 'MARK', ...STORY]),
  // Nobody joins by the Director's say — every join is the recruiting rules' (recruit.ts), from the player's ask.
  conversation: new Set(['PARTY_LEAVE', 'STANCE', 'LEAVE', 'LOOT', 'DETAIL', 'MARK', ...STORY]),
};

/** What a DETAIL may say — the room text tells it word for word. Castle Black test 4's DETAILs were story notes: the
 * girl's hopes, "the Count's anchored heart" in the crypt, "a man's footprints" for Boobarian, a key "somewhere
 * above", attendants standing in a line who weren't on the map. */
export const DETAIL_TEXT = 'a lasting physical change anyone standing in that room would now see, hear or smell: one plain sentence, under 25 words. Never a creature or person (creatures come and go only by MOVE, SPAWN or LEAVE), a feeling or intention, what something secretly is, where something is kept, or a party member. Never a door opening, shutting or giving way (only DOOR changes a door)';
/** A beat is the party's quest log: short, and only what they know. Test 4's ran to three long lines telling them how
 * to end the Count and where the mace was. */
export const BEAT_TEXT = "- one or two lines, each starting '- ', each under 20 words: what to do next and why, as an instruction to the party (a verb first), from only what the party has seen or been told — never a report of it being done (a quest-log line that says a party member does it reads as already done), never a way through they haven't found, or where something is they haven't learned";
/** Party members' genders are unknown to the game. */
export const NO_PRONOUNS = 'Never call a party member he, she, him or her: use their name.';

/**
 * Each phase's own tools (Max, 2026-10-30), on top of the state's: a tool is offered only in the phase it is any use in.
 * The puzzle's belong to the way in (a guardian may be a puzzle) and the open place; a conversation gets the ones
 * about people and the story, never the room's. A dungeon from before phases keeps PUZZLE_BYPASS in its explore set.
 */
export const PHASE_TOOLS: Record<DungeonPhase, readonly DirectorCommand['cmd'][]> = {
  entrance: ['PASSAGE', 'HINT', 'PUZZLE_BYPASS'],
  challenge: ['HINT', 'PUZZLE_BYPASS', 'CLIMAX'],
  setback: ['ROOM', 'EXIT', 'CLIMAX'],
  climax: [],
  reward: ['THREAD_CHANGE'],
};
const ROOM_TOOLS = new Set<DirectorCommand['cmd']>(['ROOM', 'EXIT', 'PUZZLE_BYPASS']);

/** What the Director may use: its state's toolkit and the phase's own. */
export function toolkitOf(state: DirectorState, phase?: DungeonPhase): ReadonlySet<DirectorCommand['cmd']> {
  if (!phase) return state === 'explore' ? new Set([...TOOLKITS.explore, 'PUZZLE_BYPASS']) : TOOLKITS[state];
  return new Set([...TOOLKITS[state], ...PHASE_TOOLS[phase].filter(c => state === 'explore' || !ROOM_TOOLS.has(c))]);
}

/** What each phase is for, told to the Director while it lasts — general to any dungeon. */
const PHASE_BRIEFS: Record<DungeonPhase, string> = {
  entrance: 'THIS PHASE — THE WAY IN: the party has not yet got past what guards the way into this place, and that is all this phase is about — by force, words, stealth or wit. PASSAGE when whoever guards it lets them by of their own will (persuaded, paid, fooled, cowed); a fight settles itself.',
  challenge: 'THIS PHASE — THE PLACE IS OPEN: the party is past the way in, and what they came for lies behind the puzzle. HINT when the story hands a player its next clue — someone who knows tells them, something catches their eye — never the answer, and only after they have tried. CLIMAX only when the story has built to its peak.',
  setback: 'THIS PHASE — THE SETBACK: something went wrong right after a win, and the same rooms now play another way. Show it by changing them: ROOM (a room\'s light, tint or air), doors, who is where. EXIT when a new way out opens in the fiction. CLIMAX when the story has built to its peak.',
  climax: 'THIS PHASE — THE CLIMAX: everything the party has done comes to a head. Keep it short and hard; add nothing that delays it.',
  reward: 'THIS PHASE — THE RESOLUTION: the climax is over. Settle each thread. THREAD_CHANGE when a thread\'s answer opens a new question that carries on past this place — the story moves on from where it was, never just ends.',
};

const SHAPES: Record<DirectorCommand['cmd'], string> = {
  DOOR: '{"cmd": "DOOR", "doorId": "<d ref>", "state": "open|closed|locked|sealed"} — also when the chat shows a door opened with no roll (a spell, the wall around it gone) and the floor plan still has it shut; never for one forced or picked, which the game rolls',
  SPAWN: `{"cmd": "SPAWN", "roomId": "<r ref>", "near": "<player name or ref, optional>", "held": "<h ref>"}
{"cmd": "SPAWN", "roomId": "<r ref>", "near": "<optional>", "count": 1, "stance": "hostile|party|surrendered", "concept": {"name": "...", "creatureType": "${CREATURE_TYPES.join('|')}", "size": "${CREATURE_SIZES.join('|')}", "targetCr": 1, "role": "${PICKABLE_ROLES.join('|')}", "appearance": "..."}}`,
  MOVE: '{"cmd": "MOVE", "entityId": "<c ref>", "roomId": "<r ref>"}',
  STANCE: '{"cmd": "STANCE", "entityId": "<c ref>", "stance": "hostile|party|surrendered|fled"}',
  LEAVE: '{"cmd": "LEAVE", "entityId": "<c ref>"}',
  REVEAL: '{"cmd": "REVEAL", "entityId": "<ref>"}',
  LOOT: '{"cmd": "LOOT", "lootId": "<l ref, to add to one>", "roomId": "<r ref, for a new one>", "name": "...", "contents": ["..."]}',
  TRAP: '{"cmd": "TRAP", "roomId": "<r ref>", "near": "<optional>", "name": "what it looks like", "kind": "damage|seal", "save": {"ability": "dex", "dc": 13}, "effect": "2d6"}',
  DISARM: '{"cmd": "DISARM", "trapId": "<t ref>"}',
  BLOCK: '{"cmd": "BLOCK", "roomId": "<r ref>", "near": "<ref or player>", "what": "rubble"}',
  CLEAR: '{"cmd": "CLEAR", "entityId": "<o ref>"}',
  DETAIL: `{"cmd": "DETAIL", "roomId": "<r ref>", "text": "${DETAIL_TEXT}"}`,
  PARTY_LEAVE: '{"cmd": "PARTY_LEAVE", "allyId": "<a ref>"}',
  MILESTONE: '{"cmd": "MILESTONE", "threadId": "<thread>", "milestoneId": "<judged milestone>", "evidence": "..."}',
  LEAD: '{"cmd": "LEAD", "leadId": "<untold lead id>", "evidence": "what they said, quoted from the chat"}',
  MILESTONE_LOST: '{"cmd": "MILESTONE_LOST", "threadId": "<thread>", "milestoneId": "<unmet milestone>", "why": "what made it impossible"}',
  MILESTONE_ADD: '{"cmd": "MILESTONE_ADD", "threadId": "<thread>", "description": "the new way the question can still be answered, one sentence"}',
  BEAT: `{"cmd": "BEAT", "threadId": "<thread>", "name": "2-6 word quest title", "description": "${BEAT_TEXT}", "condition": <condition>, "replaces": "<open beat id, optional>"}`,
  THREAD_RESOLVE: '{"cmd": "THREAD_RESOLVE", "threadId": "<thread>", "outcome": "one sentence", "evidence": "..."}',
  RECORD: '{"cmd": "RECORD", "text": "one sentence the story must remember that no game event shows", "involves": ["<refs or player names>"]}',
  MARK: '{"cmd": "MARK", "who": "<player name>", "name": "short name", "effect": "exactly what it does in play — who, when, a die or (dis)advantage or damage type"}',
  DAMAGE: '{"cmd": "DAMAGE", "who": "<player name>", "amount": 6, "type": "fire", "lethal": false} — "lethal": true kills outright, and only while a deadly puzzle is unsolved and its danger was shown',
  // The four checks are orphaned for the trial (SILVER_BULLETS_ON, dungeon/puzzleBypass.ts) — only asked when it's on.
  PUZZLE_BYPASS: SILVER_BULLETS_ON
    ? `{"cmd": "PUZZLE_BYPASS", "layerId": "<an unsolved layer of THE PUZZLE>", "how": "what they did, one sentence", "by": "<player name>", "skipped": true|false, "pieces": true|false, "effort": true|false, "wonOver": true|false} — only when the chat shows a player got past an unsolved puzzle layer in a way the game did not settle (never an answer given, a hint, a vote or a key turned — those are the game's). Any way past works — let it. Answer each of the four about what they did, strictly; the game decides from them whether it was an alternative or a silver bullet, and notes it so later puzzles are set against the silver bullets:\n${bypassQuestions()}`
    : `{"cmd": "PUZZLE_BYPASS", "layerId": "<an unsolved layer of THE PUZZLE>", "how": "what they did, one sentence", "by": "<player name>"} — only when the chat shows a player got past an unsolved puzzle layer in a way the game did not settle (never an answer given, a hint, a vote or a key turned — those are the game's). Any reasonable way past works — let it.`,
  PASSAGE: '{"cmd": "PASSAGE", "entityId": "<c ref — who guards the way in>", "why": "what won them over, one sentence"}',
  HINT: '{"cmd": "HINT", "who": "<player name, beside the puzzle>", "how": "how it reaches them, one sentence"}',
  ROOM: '{"cmd": "ROOM", "roomId": "<r ref>", "light": "dark|dim|bright", "tint": "#rrggbb", "air": "fog|embers|motes|clear"} — any of light, tint, air',
  EXIT: '{"cmd": "EXIT", "roomId": "<r ref>", "how": "the new way out, one sentence"}',
  CLIMAX: '{"cmd": "CLIMAX", "why": "what has brought the story to its peak, one sentence"}',
  THREAD_CHANGE: '{"cmd": "THREAD_CHANGE", "threadId": "<thread>", "outcome": "one sentence", "evidence": "...", "next": {"name": "2-6 word quest title", "description": "the new question, one or two lines"}}',
  CONDITION: `{"cmd": "CONDITION", "who": "<player name>", "condition": "${CONDITIONS.filter(x => x !== 'Concentrating' && x !== 'Flying').join('|')}", "remove": false} — a condition the story puts on a player (fumes that blind, a dread that frightens), or "remove": true to lift one`,
};

/** The Director's rules for one state: the shared story rules, that state's own, and only its commands — none the
 * pacing (dungeon/pacing.ts) has locked right now, and a line saying why. */
export function directorRules(state: DirectorState, pacing?: { dungeon: Dungeon; ctx: GateContext }, phase?: DungeonPhase): string {
  const locked = pacing ? locks(pacing.dungeon, pacing.ctx) : new Map();
  const people = state === 'conversation'
    ? `6. This is a conversation — your tools are about people. Joining the party is never yours: the game decides it from the player's ask, by its rules. PARTY_LEAVE when an ally parts ways of their own accord (home reached, betrayed — or one cowed into joining who sees a chance); a player telling them to wait or go is the game's, already done. LEAVE takes someone off the map who goes on their own (runs for the exit, flees).`
    : `6. People: LEAVE takes someone off the map when they go on their own — run for the exit, flee the dungeon. PARTY_LEAVE when an ally travelling with the party parts ways of their own accord: inside the dungeon they stay on the map where they parted, out of the party's fights, and come along again when asked. A player telling them to wait, hide or go no further is the game's, already done — never PARTY_LEAVE for it. Nobody joins the party outside a conversation.
7. The world: reactions fit the threads' premises. SPAWN only when the story calls for it (the master answering an insult, guards drawn by noise); a held creature comes by its ref, a new one is a concept with one of the roles — never a new one by the name of someone already here (bring them by MOVE). MOVE brings someone already here to another room — seen, it is told. Never repeat a reaction already made (read the facts and chat).\n8. Things: something a beat asks the party to take, read or use is placed first with LOOT, then named by the beat — never only in a DETAIL.${pacing ? `\n${pacingLine(pacing.dungeon, pacing.ctx)}` : ''}`;
  return `You are the Director of a tabletop dungeon. You never narrate and never speak to the players. You decide how the dungeon reacts to what just happened, and you keep the party's quest log telling the dungeon's story.

The story is a set of THREADS — what is at stake here, never an order to do things in. The party may do anything, in any order, or leave. Each thread has milestones; the engine marks the ones with a condition itself. Your job:

1. React, in proportion. Most turns need NOTHING — answer {"commands": []}. Act when something that matters happened: a milestone met, a beat completed, something important taken or destroyed, a captive freed, a trap sprung, the boss fallen, someone here agreeing to something.
2. Keep each open thread's quest moving. A thread the party knows about has one open beat (a quest). When its beat completes or a milestone is met, write the NEXT beat (BEAT) from where the story now stands — what the party knows, has and can do next — not a fixed step. A beat names real things by ref, and its condition is the fact that completes it, in the engine's terms below. Never write a beat that is already met.
3. The engine keeps the party's notes: a lead found or a milestone met goes into its thread's open quest, and a thread with none open — a hidden one surfacing — gets one by itself. Sharpen that quest with a BEAT that "replaces" it when you can say better where the story now points. A lead someone knows is found only by their words: LEAD it when the chat shows them saying it (the gist, not every word) — never before, and never write it into a BEAT before it has been told. A hidden thread the party learns of in a way the engine can't see (someone's words, a guess) surfaces by your BEAT; give the world a way to show it (a DETAIL, someone's words in the chat, a LOOT note).
4. MILESTONE only for a judged milestone (no engine condition), and only when the chat or facts plainly show it — quote the evidence. MILESTONE_LOST for one that can no longer happen in this story (the one it needs is dead, the thing is destroyed).
5. THREAD_RESOLVE when a thread's story is over in any reasonable way: won, lost, abandoned, made moot. Quote the evidence. A thread whose every milestone is met is over. A thread with NOTHING LEFT TO REACH must be settled now: THREAD_RESOLVE with the outcome its stakes give — or, only if its question can still be answered another way, MILESTONE_ADD that way. Do not resolve a thread just to end the game.
${people}
${phase ? `\n${PHASE_BRIEFS[phase]}\n` : ''}
${NO_PRONOUNS} ${CLEAR_PROSE}

Answer with one JSON object and nothing else — no prose, no markdown:
{"commands": [ zero or more commands ]}
Commands (refs in [brackets] from the scene) — these and no others:
${[...toolkitOf(state, phase)].filter(c => !locked.has(c)).map(c => SHAPES[c]).join('\n')}
A condition is one fact, or {"any": [facts]} / {"all": [facts]}. Facts:
{"fact": "room_entered", "roomId": "<r>"} · {"fact": "entity_discovered", "entityId": "<ref>"} · {"fact": "loot_taken", "lootId": "<l>"} · {"fact": "item_held", "item": "item name"} · {"fact": "item_gone", "item": "item name"} · {"fact": "creature_dead", "entityId": "<c or h>"} · {"fact": "creature_stance", "entityId": "<c>", "stance": "..."} · {"fact": "npc_joined", "entityId": "<c>"} · {"fact": "npc_left", "entityId": "<c or a>"} · {"fact": "door_state", "doorId": "<d>", "state": "open"} · {"fact": "trap_sprung", "trapId": "<t>"} · {"fact": "party_exit"} · {"fact": "milestone", "threadId": "...", "milestoneId": "..."}`;
}

/** Refs back to real ids, anywhere in a command (a condition's nested facts included). A ref may come back bare
 * ("r13") or as the scene printed it ("Chapel [r13]" — Castle Black test 2 lost a DETAIL that way). Unknown strings
 * pass through. */
function unref<T>(value: T, ids: Map<string, string>): T {
  if (typeof value === 'string') return (ids.get(value) ?? ids.get(value.match(/\[([a-z]\d+)\]\s*$/)?.[1] ?? '') ?? value) as T;
  if (Array.isArray(value)) return value.map(v => unref(v, ids)) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unref(v, ids)])) as T;
  return value;
}

/** The model's answer → commands with real ids. Anything not in this state's toolkit is dropped here; the toolkit
 * drops anything naming what isn't there. */
export function parseDirectorAnswer(raw: string, scene: Pick<DirectorScene, 'ids'>, state: DirectorState = 'explore', phase?: DungeonPhase): DirectorCommand[] {
  const tools = toolkitOf(state, phase);
  const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
  const parsed = JSON.parse(json) as { commands?: unknown };
  const list = Array.isArray(parsed.commands) ? parsed.commands : [];
  return list.filter((c): c is DirectorCommand => !!c && typeof c === 'object' && tools.has((c as { cmd?: string }).cmd as DirectorCommand['cmd']))
    .map(c => unref(c, scene.ids));
}

// One Director run per dungeon at a time; each reads the facts after the last one it saw.
const running = new Map<string, Promise<unknown>>();
const seen = new Map<string, number>();

/**
 * Runs the Director for a dungeon and returns the narrator's lines for what it changed. `force` = run even with no
 * new facts (a player's turn the engine saw nothing in — talking to a captive). No new facts and no force → no call.
 * `talkingWith` = the group is in a conversation: the Director works with the conversation toolkit (who joins, who
 * leaves) instead of the exploring one.
 */
export async function directDungeon(cid: string, dungeon: Dungeon, players: string[], chat: ChatPayload[], provider: StoryProviderAdapter, force = false, talkingWith?: string): Promise<string[]> {
  if (!dungeon.threads?.some(t => t.status === 'open')) return [];
  const key = `${cid}:${dungeon.id}`;
  const prev = running.get(key) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(async () => {
    const facts = dungeon.facts ?? [];
    const from = seen.get(key) ?? facts.length - Math.min(facts.length, 5);
    const newFacts = facts.slice(from);
    if (!newFacts.length && !force) return [];
    seen.set(key, facts.length);
    const beats = (await readQuests(cid, VISIBLE_QUEST_STATUSES)).filter(q => q.sourceDungeonId === dungeon.id && q.threadId);
    const state: DirectorState = talkingWith ? 'conversation' : 'explore';
    const scene = buildDirectorScene(dungeon, players, beats, newFacts, chat, await loadPartyAllies(cid), talkingWith, talkingWith ? await feelingsOf(cid, toSlug(talkingWith)) : {});
    // No forced schema: strict json_schema (OpenAI, Kimi, LM Studio) needs every field of every command and nested
    // condition spelled out and required — the prompt spells the shape out instead, and the reply is cut to its JSON.
    const messages: ChatMessage[] = [{ role: 'user', content: scene.text }];
    try {
      const pacing = { dungeon, ctx: await pacingContext(cid, dungeon, !newFacts.length) };
      const phase = phaseOf(dungeon);
      const raw = await withUsageTags({ campaign: cid, kind: `director-${state}` }, () => provider.chat(directorRules(state, pacing, phase), messages));
      // One who talks first turns only by the talk's hostility meter (dungeon/hostility.ts) — never by the Director.
      const talks = talkingWith ? holdingTalker(dungeon, talkingWith) : undefined;
      const answered = parseDirectorAnswer(raw, scene, state, phase).filter(c => !(talks && c.cmd === 'STANCE' && c.entityId === talks.id && c.stance === 'hostile'));
      // The pacing has the last word on what the dungeon may do now — the prompt only tells it.
      const { kept: commands, refused } = gate(dungeon, answered, { ...pacing.ctx, now: await getWorldTimeSecs(cid) });
      for (const r of refused) logDebug(`[pacing] ${dungeon.name}: refused ${r.cmd.cmd} — ${r.why}`);
      logDebug(`[director] ${dungeon.name} (${state}): ${newFacts.length} new fact(s) → ${commands.length ? JSON.stringify(commands) : 'no change'}`);
      const lines = commands.length ? await runDirectorCommands(cid, dungeon, commands, provider) : [];
      // What its own commands recorded (a DETAIL, a LEAVE) is already known to it — never a reason to wake again.
      seen.set(key, dungeon.facts?.length ?? 0);
      return lines;
    } catch (err) {
      logError('director:directDungeon', err);
      return [];
    }
  });
  running.set(key, run);
  return run;
}
