// The dungeon manifest, written by a team of focused calls (Planning VDM, streamed) — each does one job, is checked by
// the engine, and gets one retry naming every gap. fetchManifest (manifest.ts) runs them in order:
//   A skeleton  — the threads, and the cast and things they need (no rooms yet)
//   A2 phases   — the five-room-dungeon shape (roleplayingtips.com/5-room-dungeons): entrance and guardian,
//                 challenge, setback, climax, reward — phases of the adventure, never literal rooms, met in any order
//   B floor plan — the rooms and how they connect, drawn to hold the skeleton, each in a phase with its own image
//   C doors     — one decision per connection; a lock's key goes in a room the party can reach without it
//   D0 roster   — the kinds of ordinary enemy the place fields, and how each fights (rosterStage.ts)
//   D placement — every cast member, thing and searched lead into a room, and each room's fight: its tier and which
//                 roster kinds are there (the bodies are bought for the party at session start, encounterBuild.ts)
//   E per room  — prose (description, dressing), contents (creatures, traps, loot), furnishing (props, air) — in parallel
//   F look      — theme, light and every room's floor material, seen whole so textures are reused
//   G facts     — what marks each milestone and opening met, against the names actually placed
// Every prompt opens with the same block (stageContext) so a provider's prefix cache can reuse it.
import { CRAWL_COMBAT_SHARE, ENCOUNTER_TIERS, MATERIAL_CATEGORIES, ROOM_EXPOSURES, type CrawlCombat, type EncounterTier, type PuzzleDifficulty, type RosterVariant } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { focused } from '../utils/llmJson.ts';
import { FLOOR_PROP_CATEGORIES } from './propDressing.ts';
import { CLEAR_PROSE, placeAsObject } from '../clearProse.ts';
import {
  BOSS_RULE, CREATURE_FIELDS, cleanFact, dropUnreachableLocks,
  type DoorState, type ManifestRoom, type OpeningQuest, type PlacedNames, type RawCreatureConcept,
} from './manifest.ts';

export interface StageContext {
  name: string;
  dungeonType: string;
  story: string;
  lore?: string;
  opening: OpeningQuest[];
  partyLevel: number;
  roomRange: [number, number];
  /** A dungeon crawl is the whole game: more threads. */
  crawl: boolean;
  /** A crawl's combat setting — how many rooms hold a fight (fitCombat). Unset: the model's own mix. */
  combat?: CrawlCombat;
  /** How hard the place's puzzle is (puzzleStage.ts). Unset: medium. */
  puzzleDifficulty?: PuzzleDifficulty;
  /** The clock and weather (manifest.ts) — '' without one. */
  timeBlock: string;
  /** The floor materials this genre already has art for (genreTiles.ts) — '' without a genre. */
  genreBlock: string;
  themeFallback: string;
}

export interface SkeletonThread {
  id: string; name: string; premise: string; stakes: string; revealed: boolean;
  milestones: { id: string; description: string }[];
  opening?: OpeningQuest;
}
export type CastCreature = RawCreatureConcept & { id: string; thread?: string };
export interface CastThing { id: string; item: string; thread?: string; why?: string }
/** How the party hears of a thread before reaching it: carried by a cast creature or thing, or shown by a room's search. */
export interface CastLead { id: string; thread: string; note: string; carrier: string; pointsTo: string }
export interface Skeleton { threads: SkeletonThread[]; creatures: CastCreature[]; things: CastThing[]; leads: CastLead[] }

export const PHASES = [
  { id: 'entrance', name: 'Entrance and guardian', job: 'How the party gets in, and what stands in the way. It explains why this place is still intact — why no one has looted, cleared or fixed it — and starts the action early: a guardian set there on purpose, a creature that has made its lair in the way, a hidden, trapped or hazardous way in, an entrance that needs a key, a word or a rite. It may be a fight, but need not be. It sets the mood the rest of the place keeps.' },
  { id: 'challenge', name: 'Puzzle or roleplaying challenge', job: 'The stretch steel can\'t solve: someone to talk round, bluff or befriend, a mechanism or riddle to work out, a trail of clues to piece together. A change of pace from the entrance — if that was a fight, this is not. Several ways through, so play never stalls, and its answer is hinted at earlier.' },
  { id: 'setback', name: 'Trick or setback', job: 'A reversal that raises the tension, coming right after a win: a false victory, a rescued prisoner who is not what they seem, a way out that closes behind them, the thing they came for found broken or cursed, a companion who turns, a resource stripped away before the climax. Never a dead end: the party finds its own way through, by any approach that fits the fiction — write no set answer.' },
  { id: 'climax', name: 'Climax', job: 'The memorable conflict the place builds to — usually the boss. Terrain that changes the fight; something said before or after (the villain stalls, rages, bargains, gives last words); warnings earlier that let it prepare; a weakness the party can find and use. It may end some other way than a fight — a wager, a duel, a bargain.' },
  { id: 'reward', name: 'Reward and revelation', job: 'What winning gives, and the turn that makes it memorable: the reward is not what it seemed, a clue to something larger hidden in the treasure, a rival arriving while they are weakened, the truth of why it all happened. It need not be a place of its own — it can be a turn inside the climax. It never contradicts the lore.' },
] as const;
export type PhaseId = (typeof PHASES)[number]['id'];
export interface PhaseDesign { id: PhaseId; concept: string; plays: string; spaces: string; images: string[]; cast: string[] }

export interface PlanRoom {
  name: string; size: 'small' | 'medium' | 'large'; purpose: string; connectsTo: string[];
  /** Which phase of the adventure it serves, or 'between' for a room that only joins others. */
  phase: PhaseId | 'between';
  /** The one striking image only this room has — what its prose is built around. */
  signature: string;
  role?: 'entrance' | 'exit'; floor?: number; isHallway?: boolean; isStairwell?: boolean; stairsTo?: string; exposure?: string;
}

export interface DoorPlan { between: [string, string]; state: DoorState; label?: string; barred?: boolean; lockpickDC?: number; key?: { item: string; room: string } }

export const TREASURES = ['none', 'minor', 'major'] as const;
export type Treasure = (typeof TREASURES)[number];
/** A room's slot: its fight's tier and the roster kinds expected in it (variants, reason), its treasure and trap. */
export interface RoomSlot { encounter: EncounterTier; variants?: string[]; reason?: string; treasure: Treasure; trap: boolean; note?: string }
export interface Placement { place: Record<string, string>; rooms: Record<string, RoomSlot> }

export interface RoomProse { description: string; spotlight?: string[]; dressing?: unknown; hiddenDressing?: unknown }
export interface RoomContents { traps?: unknown[]; loot?: { name?: unknown; hideDC?: unknown; contents?: unknown }[] }
export interface RoomFurnishing { propCategories?: unknown; environmentVfx?: unknown }
export interface Look { theme?: unknown; illumination?: unknown; rooms: Record<string, { material?: unknown; materialDescription?: unknown; materialCategory?: unknown; materialReuse?: unknown }> }
export interface Facts { milestones: Record<string, unknown>; openings: Record<string, unknown> }

type Progress = (stage: string) => void;
const str = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const list = <T>(v: unknown): T[] => Array.isArray(v) ? v as T[] : [];
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
const gaps = (found: string[]) => found.length ? found.slice(0, 12).join(' ') : null;
const STOP = new Set(['the', 'and', 'with', 'from', 'that', 'this', 'their', 'into', 'some', 'what', 'where', 'have']);
const words = (s: string) => s.toLowerCase().match(/[a-z]{4,}/g)?.filter(w => !STOP.has(w)) ?? [];
/** Two texts name a common thing — a shared word of four letters or more. */
const sharesWord = (a: string, b: string) => { const bw = new Set(words(b)); return words(a).some(w => bw.has(w)); };

/** The block every stage opens with — the same bytes for each, so it caches. */
export function stageContext(c: StageContext): string {
  const story = c.story ? `\nWhat is happening (the scenario this place serves):\n${c.story}\n` : '';
  const lore = c.lore ? `\nThe lore this place stands on (established — build from it):\n${c.lore}\nName people, relics, orders and events only from this lore; invent no other proper nouns. The place shows it the way a visitor would meet it (a portrait, an inscription, a relic, a grave), never as a history lesson.\n` : '';
  const opening = c.opening.length ? `\nThe party's opening quest is already decided:\n${c.opening.map(q => `- ${q.id} — ${q.name}: ${q.description}`).join('\n')}\n` : '';
  return `You are one of a team designing "${c.name}" (${c.dungeonType}), a place a party of level ${c.partyLevel} D&D 2024 characters will explore. Each member of the team does ONE job and hands it on; yours is at the end. Do only that job, and do it richly — the next members build on exactly what you write.
${CLEAR_PROSE}
${story}${lore}${opening}${c.timeBlock}`;
}

// ---------------------------------------------------------------------------------------------------------------- A

function skeletonPrompt(c: StageContext): string {
  const threads = c.crawl ? '3-5 threads — this place IS the whole game, and it ends when every thread is resolved one way or another' : '1-3 threads';
  const opening = c.opening.length ? ` The opening quest above is its "opening", id, name and description verbatim.` : '';
  return `${stageContext(c)}
YOUR JOB: the story beneath this place — its threads, and the creatures and things those threads need. How the party hears of each strand is the next member's job. No rooms: the floor plan is drawn after you, to hold what you write here, so say what each one is and why it matters.

Return ONLY JSON:
{
  "threads": [{
    "id": "kebab-slug, unique",
    "name": "2-6 words",
    "premise": "2-3 sentences: what is really going on in this strand — who wants what, what is hidden, what happens if no one interferes. Never shown to players; the game's Director reads it to make the place react.",
    "stakes": "1-2 sentences: what becomes of this place, its people or the world beyond if the party leaves this unresolved — never only what the party itself loses.",
    "revealed": "boolean — true ONLY for the one strand the party arrives knowing about (why they came). Every other strand starts hidden and surfaces in play.",
    "milestones": [{ "id": "kebab-slug, unique across everything", "description": "one sentence — something that CAN happen in this strand (found, freed, destroyed, learned, killed, struck a bargain)" }],
    "opening": { "id": "kebab-slug", "name": "short quest title", "description": "2-3 short lines, each starting with '- ' — what the party sets out to do first" }
  }],
  "creatures": [${CREATURE_FIELDS.replace('"isBoss"', '"thread": "the id of the thread this creature belongs to",\n        "isBoss"')}],
  "things": [{ "id": "kebab-slug, unique", "item": "the object itself in a few words, as it would be listed when found", "thread": "thread id", "why": "one sentence — what it does in the story (what it proves, opens, ends or protects)" }]
}

Threads (${threads}): the story as strands of what is at stake — NEVER steps in an order. The party may do anything in any order, or leave at any time; a strand ends however their choices end it (won, lost, fled, made moot). Strands touch each other — the ritual and its master, the captive and the record that names them, the weapon the master fears — so what the party does in one changes another. Never generic filler ("explore the place", "find the exit"). Exactly one strand is revealed and has an "opening".${opening}

Creatures: ONLY the ones the story needs by name — its villain, a captive, someone who talks, a guardian the story turns on. Ordinary monsters and guards come from the place's roster, written after you; don't list them. A captive or anyone on the party's side gets "side" naming the party's side. ${BOSS_RULE}

Things: what the threads turn on — a relic to destroy, a record that names someone, a weapon the villain fears, an object to bring back — and the written things (a letter, a journal, a map) through which the party will hear of the hidden strands. Each one concrete and specific enough to recognise when found, and small enough to pick up and carry off — something fixed in place is part of a room, never a thing. No keys: doors are another member's job.`;
}

function checkSkeleton(c: StageContext) {
  return (raw: unknown): Skeleton | string => {
    const r = obj(raw);
    const found: string[] = [];
    // Format, not content: a repeated id is renamed, a bad "appears" dropped, a second boss or revealed thread
    // stood down — none of it is worth a retry, and on the three that matter a retry costs the whole dungeon.
    const ids = new Set<string>();
    const own = (id: string, fallback: string) => { let x = id || fallback; for (let n = 2; ids.has(x); n++) x = `${id || fallback}-${n}`; ids.add(x); return x; };
    let revealedSeen = false;
    const threads: SkeletonThread[] = list<Record<string, unknown>>(r.threads).map((t, i) => {
      const o = obj(t.opening);
      const opening = str(o.id) && str(o.name) && str(o.description) ? { id: str(o.id), name: str(o.name), description: str(o.description) } : undefined;
      const revealed = t.revealed === true && !revealedSeen;
      if (revealed) revealedSeen = true;
      return { id: own(str(t.id), `thread-${i + 1}`), name: str(t.name), premise: str(t.premise), stakes: str(t.stakes), revealed, milestones: list<Record<string, unknown>>(t.milestones).filter(m => str(m.description)).map((m, j) => ({ id: own(str(m.id), `milestone-${i + 1}-${j + 1}`), description: str(m.description) })), ...(opening ? { opening } : {}) };
    });
    if (threads.length && !revealedSeen) threads[0]!.revealed = true;
    const [min, max] = c.crawl ? [3, 5] : [1, 3];
    if (threads.length < min || threads.length > max) found.push(`Write ${min}-${max} threads (you wrote ${threads.length}).`);
    for (const t of threads) {
      if (!t.name || !t.premise) found.push(`Thread "${t.id}" needs a name and a premise.`);
      if (!t.milestones.length) found.push(`Thread "${t.id}" has no milestones.`);
    }
    // An opening quest given beforehand becomes the revealed thread's opening by itself (parseThreads).
    if (!c.opening.length && threads.some(t => t.revealed && !t.opening)) found.push('The revealed thread needs its "opening".');
    const milestones = new Set(threads.flatMap(t => t.milestones.map(m => m.id)));
    let bossSeen = false;
    const creatures = list<CastCreature>(r.creatures).filter(x => str(x.name)).map((x, i) => {
      const { appears, isBoss, ...rest } = x;
      const boss = !!isBoss && !bossSeen;
      if (boss) bossSeen = true;
      return { ...rest, id: own(str(x.id), `creature-${i + 1}`), name: str(x.name), ...(boss ? { isBoss: true } : {}), ...(typeof appears === 'string' && milestones.has(appears) ? { appears } : {}) };
    });
    const things = list<Record<string, unknown>>(r.things).filter(x => str(x.item)).map((x, i) => ({ id: own(str(x.id), `thing-${i + 1}`), item: str(x.item), thread: str(x.thread), why: str(x.why) }));
    return gaps(found) ?? { threads, creatures, things, leads: [] };
  };
}

export const writeSkeleton = (c: StageContext, a: StoryProviderAdapter, onToken: (t: string) => void, progress: Progress) => {
  progress('Outlining the story…');
  // Three tries: without a story there is no dungeon to build, only the generic one.
  return focused('manifest skeleton', a, onToken, skeletonPrompt(c), checkSkeleton(c), 3);
};

// --------------------------------------------------------------------------------------------------------------- A1

function leadsPrompt(c: StageContext, s: Skeleton): string {
  return `${stageContext(c)}
The threads (id — name):
${s.threads.map(t => `- ${t.id} — ${t.name}${t.revealed ? ' (the party arrives knowing it)' : ' (HIDDEN — the party must hear of it)'}: ${t.premise}`).join('\n')}
Who and what the story has (id: what it is) — the only ids you may use:
${castLines(s)}

YOUR JOB: the leads — how the party HEARS of each strand before reaching it. A lead is carried by a written thing found, by someone who talks, or shown by a close search of a room. A lead never resolves anything; a milestone does.

Return ONLY JSON:
{ "leads": [{
  "id": "kebab-slug, unique",
  "thread": "a thread id above",
  "note": "one sentence, as the party would jot it in their journal — what they LEARNED and what it points them toward, naming that creature or thing; never how it ends, never a description of the object that carries it",
  "carrier": "the id above of the thing or creature that gives it — or \\"search\\" for something a close look at a room shows",
  "pointsTo": "the id above of the creature or thing it points toward"
}] }

1-3 leads per thread, most of all for the hidden ones — every hidden thread needs at least one. "carrier" and "pointsTo" are ids from the list above (or "search" as carrier), never a milestone, never two of the same.`;
}

function checkLeads(s: Skeleton, keep: (l: CastLead[]) => void) {
  const cast = new Set([...s.creatures.map(x => x.id), ...s.things.map(x => x.id)]);
  const threads = new Set(s.threads.map(t => t.id));
  const target = (id: string) => s.creatures.find(x => x.id === id)?.name ?? s.things.find(x => x.id === id)?.item ?? '';
  return (raw: unknown): CastLead[] | string => {
    const found: string[] = [];
    const ids = new Set<string>();
    const leads = list<Record<string, unknown>>(obj(raw).leads).map(l => ({ id: str(l.id), thread: str(l.thread), note: str(l.note), carrier: str(l.carrier), pointsTo: str(l.pointsTo) })).filter(l => {
      const why = !l.note ? 'has no note'
        : !threads.has(l.thread) ? `names no thread ("${l.thread}")`
        : l.carrier !== 'search' && !cast.has(l.carrier) ? `has carrier "${l.carrier}", which is no id on the list (or "search")`
        : !cast.has(l.pointsTo) ? `points to "${l.pointsTo}", which is no id on the list`
        : l.carrier === l.pointsTo ? 'is carried by the very thing it points to'
        : !sharesWord(l.note, target(l.pointsTo)) ? `never says what it points to (${target(l.pointsTo)}) — a lead is what the party learns and where it leads`
        : undefined;
      if (why) found.push(`Lead "${l.id}" ${why}.`);
      return !why;
    }).map(l => { let id = l.id || 'lead'; for (let n = 2; ids.has(id); n++) id = `${l.id || 'lead'}-${n}`; ids.add(id); return { ...l, id }; });
    keep(leads);
    for (const t of s.threads.filter(t => !t.revealed)) if (!leads.some(l => l.thread === t.id)) found.push(`Hidden thread "${t.id}" has no lead — the party could never hear of it.`);
    return gaps(found) ?? leads;
  };
}

/** The leads. Never fatal: when every try has gaps, the good leads of the last try are kept — a thread with none still
 * surfaces through the Director. */
export async function writeLeads(c: StageContext, s: Skeleton, a: StoryProviderAdapter, onToken: (t: string) => void, progress: Progress): Promise<CastLead[]> {
  progress('Laying the trail of leads…');
  let best: CastLead[] = [];
  const leads = await focused('manifest leads', a, onToken, leadsPrompt(c, s), checkLeads(s, l => { if (l.length >= best.length) best = l; })) ?? best;
  // A hidden thread still without one gets a member of its own, asked for that thread alone.
  const bare = s.threads.filter(t => !t.revealed && !leads.some(l => l.thread === t.id));
  const more = await Promise.all(bare.map(t => {
    let got: CastLead[] = [];
    const one: Skeleton = { ...s, threads: [t] };
    return focused(`manifest leads (${t.id})`, a, onToken, leadsPrompt(c, one), checkLeads(one, l => { if (l.length >= got.length) got = l; })).then(x => x ?? got);
  }));
  const ids = new Set(leads.map(l => l.id));
  return [...leads, ...more.flat().map(l => { let id = l.id; for (let n = 2; ids.has(id); n++) id = `${l.id}-${n}`; ids.add(id); return { ...l, id }; })];
}

/** The cast as later stages are shown it — one line each, by id. */
export function castLines(s: Skeleton): string {
  return [
    ...s.creatures.map(x => `- ${x.id}: ${x.name}${x.isBoss ? ' (the boss)' : ''} — ${str(x.appearance)}${x.appears ? ` [arrives when milestone ${x.appears} is met]` : ''}`),
    ...s.things.map(x => `- ${x.id}: ${x.item} — ${x.why ?? ''}`),
  ].join('\n');
}

const threadLines = (s: Skeleton) => s.threads.map(t => `- ${t.name}${t.revealed ? ' (why the party came)' : ''}: ${t.premise}`).join('\n');

// --------------------------------------------------------------------------------------------------------------- A2

const phaseLines = (phases: PhaseDesign[]) => phases.map(p => `- ${PHASES.find(x => x.id === p.id)!.name}: ${p.concept} How it plays: ${p.plays} Where: ${p.spaces}`).join('\n');

function phasePrompt(c: StageContext, s: Skeleton, phase: (typeof PHASES)[number], before: PhaseDesign[]): string {
  return `${stageContext(c)}
The story, as the team has written it:
${threadLines(s)}
Who and what it needs:
${castLines(s)}
${before.length ? `The phases already designed — build on them, and don't repeat their kind of challenge or their images:\n${phaseLines(before)}\n` : ''}
The adventure has five phases, after the five-room dungeon: entrance and guardian, a puzzle or roleplaying challenge, a trick or setback, the climax, and the reward and revelation. They are phases of the adventure, NOT single rooms: one may span several rooms, and the party may meet them in any order.

YOUR JOB: design ONE phase of this place — ${phase.name.toUpperCase()}. ${phase.job}

Return ONLY JSON:
{
  "concept": "2-4 sentences: what this phase is in THIS place and story — specific, never generic",
  "plays": "1-3 sentences: what the party faces at the table, and that more than one approach can get them through",
  "spaces": "where in the place it happens — the kinds of rooms (one or several), or 'within the climax' for a turn with no place of its own",
  "images": ["2-3 striking, concrete images only this phase has — what a player would still remember a month later"],
  "cast": ["ids from the list above of the creatures and things that belong to this phase — [] if none"]
}`;
}

function checkPhase(id: PhaseId, s: Skeleton) {
  const known = new Set([...s.creatures.map(x => x.id), ...s.things.map(x => x.id)]);
  return (raw: unknown): PhaseDesign | string => {
    const r = obj(raw);
    const p: PhaseDesign = { id, concept: str(r.concept), plays: str(r.plays), spaces: str(r.spaces), images: list<unknown>(r.images).map(str).filter(Boolean), cast: list<unknown>(r.cast).map(str).filter(x => known.has(x)) };
    const found = [!p.concept && 'Write the "concept".', !p.plays && 'Write how it "plays".', p.images.length < 2 && 'Give 2-3 "images".'].filter((x): x is string => !!x);
    return gaps(found) ?? p;
  };
}

/** The five phases, one call each, in order — each sees the ones before it, so they vary. A phase that fails is left out. */
export async function writePhases(c: StageContext, s: Skeleton, a: StoryProviderAdapter, onToken: (t: string) => void, progress: Progress): Promise<PhaseDesign[]> {
  const out: PhaseDesign[] = [];
  for (const phase of PHASES) {
    progress(`Shaping the ${phase.name.toLowerCase()}…`);
    const got = await focused(`manifest phase ${phase.id}`, a, onToken, phasePrompt(c, s, phase, out), checkPhase(phase.id, s));
    if (got) out.push(got);
  }
  return out;
}

/** The phases as the story pass is handed them: its setback trigger and hidden twist are written to this design. */
export const phasesForStory = (phases: PhaseDesign[]) => phases.length ? `\nThe shape this place was designed to (five-room-dungeon phases, met in any order) — build its setback trigger on the setback phase, and its revelation as a hidden truth:\n${phaseLines(phases)}\n` : '';

// ---------------------------------------------------------------------------------------------------------------- B

function floorPlanPrompt(c: StageContext, s: Skeleton, phases: PhaseDesign[]): string {
  const [min, max] = c.roomRange;
  const searched = s.leads.filter(l => l.carrier === 'search');
  return `${stageContext(c)}
The story, as the team has written it:
${threadLines(s)}
Who and what it needs somewhere to be:
${castLines(s)}${searched.length ? `\nThings a close search of some room should turn up:\n${searched.map(l => `- ${l.note}`).join('\n')}` : ''}
${phases.length ? `The phases of the adventure (each spans one or more rooms; the party meets them in any order):\n${phaseLines(phases)}\n` : ''}
YOUR JOB: the floor plan — the ${min}-${max} ROOMS of this place and how they connect. A room is any distinct PLACE a party can stand in, indoors or out: a street, a courtyard, a cave chamber and a kitchen are all rooms. Give the story's cast and things fitting places to be (where a captive is kept, where a relic is guarded, where the villain rules) — but someone else decides exactly who goes where.

Return ONLY JSON:
{ "rooms": [{
  "name": "string — plain functional name",
  "purpose": "one or two sentences — what this room is for, what it holds and what goes on in it. The members after you write its description, contents and furniture from this, so be specific.",
  "phase": "${PHASES.map(p => p.id).join('|')}|between — the phase of the adventure this room serves, or between for a room that only joins others (a hallway, a landing)",
  "signature": "one striking, concrete image only THIS room has — what it is remembered by. Every room's is different: no two rooms share a motif.",
  "size": "small|medium|large",
  "role": "entrance|exit — omit for a normal room. Usually one of each, sometimes more.",
  "exposure": "open|windowed|enclosed — how much sky it gets. open: under the open sky (a courtyard, yard, roofless ruin, street, clearing). windowed: indoors with windows, skylights or arrow-slits. enclosed: no daylight at all (a cellar, crypt, inner corridor, cave, sealed vault).",
  "isHallway": "boolean — true if its job is passage (a corridor or hallway) rather than a destination. Never for a stairwell.",
  "floor": "number — omit for a single-floor place. 0 or omitted = ground floor, negative = basement, positive = upper floors. The ${min}-${max} rooms are spread across the floors, never added per floor.",
  "isStairwell": "boolean — multi-floor only: this room IS the vertical link between two floors. Always a fixed 2x2 passage, never a destination.",
  "stairsTo": "string — isStairwell rooms only: the EXACT name of the isStairwell room on the adjacent floor it links to. Every floor change needs exactly one such pair, naming each other.",
  "connectsTo": "string[] — REQUIRED. The rooms on THIS SAME FLOOR this one opens straight onto. Every room must be reachable from the entrance through these (and stair pairs)."
}] }

Give the entrance, challenge and climax phases at least one room each (the setback and reward may happen inside other phases' rooms). Rooms are the REAL rooms a place of this exact type would have — plain functional names even where the phase they serve is strange, never evocative diction (write "Chapel", never "Weeping Narthex"; "Cave Chamber", never "Hall of Whispering Bones"). Repeated room types take a letter or number the way a real place would ("Cell A", "Cell B"). A building with more than a couple of rooms has its hallways as rooms of their own. Only go multi-floor when the place really would be.
A ROOM IS A PLACE, NEVER A THING: a wrecked cart, a statue or an overturned wagon stands IN a room. A vehicle is a room only when the party walks around inside a large one (a ship's deck). Two rooms connect only where a person could really walk straight from one into the other.`;
}

/** Room names reachable from the entrance through connectsTo and stair pairs, both ways. */
export function reachable(rooms: { name: string; role?: string; connectsTo?: string[]; stairsTo?: string }[]): Set<string> {
  const near = new Map(rooms.map(r => [r.name, new Set<string>()]));
  for (const r of rooms) for (const n of [...r.connectsTo ?? [], ...r.stairsTo ? [r.stairsTo] : []]) if (near.has(n)) { near.get(r.name)!.add(n); near.get(n)!.add(r.name); }
  const start = rooms.find(r => r.role === 'entrance') ?? rooms[0];
  const seen = new Set(start ? [start.name] : []);
  for (const name of seen) for (const n of near.get(name) ?? []) seen.add(n);
  return seen;
}

function checkFloorPlan(c: StageContext) {
  return (raw: unknown): PlanRoom[] | string => {
    const found: string[] = [];
    const rooms: PlanRoom[] = list<Record<string, unknown>>(obj(raw).rooms).map(r => ({
      name: str(r.name), purpose: str(r.purpose), signature: str(r.signature),
      phase: [...PHASES.map(p => p.id), 'between' as const].find(p => p === r.phase) ?? 'between',
      size: (['small', 'medium', 'large'] as const).find(s => s === r.size) ?? 'medium',
      connectsTo: list<unknown>(r.connectsTo).map(str).filter(Boolean),
      ...(r.role === 'entrance' || r.role === 'exit' ? { role: r.role } : {}),
      ...(typeof r.floor === 'number' && Number.isInteger(r.floor) && r.floor !== 0 ? { floor: r.floor } : {}),
      ...(r.isHallway === true ? { isHallway: true } : {}),
      ...(r.isStairwell === true ? { isStairwell: true } : {}),
      ...(str(r.stairsTo) ? { stairsTo: str(r.stairsTo) } : {}),
      ...(ROOM_EXPOSURES.includes(r.exposure as never) ? { exposure: r.exposure as string } : {}),
    }));
    // The range is a target, not a wall: two either side is still the place the plan describes.
    const [min, max] = c.roomRange;
    if (rooms.length < min - 2 || rooms.length > max + 2) found.push(`Write ${min}-${max} rooms (you wrote ${rooms.length}).`);
    const byName = new Map(rooms.map(r => [r.name, r]));
    if (byName.size !== rooms.length || rooms.some(r => !r.name)) found.push('Every room needs its own unique name.');
    if (!rooms.some(r => r.role === 'entrance') && rooms[0]) rooms[0].role = 'entrance';
    for (const p of ['entrance', 'challenge', 'climax'] as const) if (!rooms.some(r => r.phase === p)) found.push(`No room serves the ${p} phase.`);
    const sigs = rooms.filter(r => !r.isStairwell).map(r => r.signature.toLowerCase());
    if (sigs.some(x => !x)) found.push('Every room but a stairwell needs its "signature".');
    else if (new Set(sigs).size !== sigs.length) found.push('Two rooms share a signature — each room needs its own.');
    for (const r of rooms) {
      if (!r.purpose) found.push(`"${r.name}" has no purpose.`);
      // Format, not content: a link to no room, or across floors (20b wrote these into both Castle Black tries), is
      // dropped — floors join only by stair pairs. A room that leaves cut off is the gap the walk below names.
      r.connectsTo = r.connectsTo.filter(n => byName.has(n) && n !== r.name && (byName.get(n)!.floor ?? 0) === (r.floor ?? 0));
    }
    if (gaps(found)) return gaps(found)!;
    // How rooms join is geometry, and the engine's to finish: 20b wired floors wrong in four Castle Black and keep tries
    // in five (2026-10-23), each a whole dungeon lost to the generic one.
    return wire(rooms);
  };
}

const floorOf = (r: PlanRoom) => r.floor ?? 0;

/**
 * The plan made walkable: stairwells paired across floors (a loose one with another loose one, else made a plain room),
 * every cut-off room joined to the nearest reachable room on its floor, and a floor nothing reaches given a stair pair
 * of its own down to the nearest floor that is reached. Rooms keep the model's names; added stairs are named for where
 * they lead.
 */
export function wire(rooms: PlanRoom[]): PlanRoom[] {
  const byName = new Map(rooms.map(r => [r.name, r]));
  // A room whose stairsTo names a room on another floor is a stairwell, whether or not it said so (20b left the flag
  // off both of a Castle Black pair, and the layout then cut the crypt floor away); stairsTo anywhere else is dropped.
  for (const r of rooms) {
    const other = r.stairsTo ? byName.get(r.stairsTo) : undefined;
    if (other && floorOf(other) !== floorOf(r)) r.isStairwell = true;
    else if (!r.isStairwell) delete r.stairsTo;
  }
  const paired = (r: PlanRoom) => { const p = r.stairsTo ? byName.get(r.stairsTo) : undefined; return !!p?.isStairwell && p.stairsTo === r.name && floorOf(p) !== floorOf(r); };
  for (const r of rooms.filter(x => x.isStairwell && !paired(x))) {
    const p = r.stairsTo ? byName.get(r.stairsTo) : undefined;
    if (p?.isStairwell && floorOf(p) !== floorOf(r) && !paired(p)) { p.stairsTo = r.name; continue; }
    const other = rooms.filter(x => x !== r && x.isStairwell && !paired(x) && floorOf(x) !== floorOf(r)).sort((a, b) => Math.abs(floorOf(a) - floorOf(r)) - Math.abs(floorOf(b) - floorOf(r)))[0];
    if (other) { r.stairsTo = other.name; other.stairsTo = r.name; }
  }
  for (const r of rooms.filter(x => x.isStairwell && !paired(x))) { delete r.isStairwell; delete r.stairsTo; }
  const join = (a: PlanRoom, b: PlanRoom) => { a.connectsTo.push(b.name); b.connectsTo.push(a.name); };
  for (let guard = 0; guard < rooms.length; guard++) {
    const reached = reachable(rooms);
    const cut = rooms.filter(r => !reached.has(r.name));
    if (!cut.length) break;
    const lost = cut[0]!;
    const sameFloor = rooms.filter(r => reached.has(r.name) && floorOf(r) === floorOf(lost) && !r.isStairwell);
    if (sameFloor.length) { join(lost, sameFloor.find(r => r.isHallway) ?? sameFloor[0]!); continue; }
    const target = rooms.filter(r => reached.has(r.name) && !r.isStairwell).sort((a, b) => Math.abs(floorOf(a) - floorOf(lost)) - Math.abs(floorOf(b) - floorOf(lost)))[0];
    if (!target) break;
    const unique = (n: string) => { let x = n; for (let k = 2; byName.has(x); k++) x = `${n} ${k}`; return x; };
    const up: PlanRoom = { name: unique(`Stairs to ${target.name}`), size: 'small', purpose: `A stair joining this floor to ${target.name}.`, signature: `steps worn into a hollow, leading toward ${target.name}`, phase: 'between', connectsTo: [], isStairwell: true, ...(lost.floor ? { floor: lost.floor } : {}) };
    const down: PlanRoom = { name: unique(`Stairs to ${lost.name}`), size: 'small', purpose: `A stair joining this floor to ${lost.name}.`, signature: `a stairhead opening toward ${lost.name}`, phase: 'between', connectsTo: [], isStairwell: true, ...(target.floor ? { floor: target.floor } : {}) };
    up.stairsTo = down.name; down.stairsTo = up.name;
    join(up, lost); join(down, target);
    rooms.push(up, down); byName.set(up.name, up); byName.set(down.name, down);
  }
  return rooms;
}

export const writeFloorPlan = (c: StageContext, s: Skeleton, phases: PhaseDesign[], a: StoryProviderAdapter, onToken: (t: string) => void, progress: Progress) => {
  progress('Drawing the floor plan…');
  return focused('manifest floor plan', a, onToken, floorPlanPrompt(c, s, phases), checkFloorPlan(c), 3);
};

// --------------------------------------------------------------------------------------------------------------- B2

function namesPrompt(c: StageContext, rooms: PlanRoom[]): string {
  return `${stageContext(c)}
The rooms of this place, with what each is for:
${rooms.map(r => `- ${r.name}: ${r.purpose}`).join('\n')}

YOUR JOB: the room names. A name is what a real place of this kind would call the room — the people who built and used it (Chapel, Kitchen, Cell B, the Steward's Office, Lower Landing). Find every name that is evocative, poetic or a story label instead (it names a mood, a legend, a monster or a relic rather than what the room is) and give it a plain one. Leave plain names alone.

Return ONLY JSON: { "renames": { "<current name>": "<plain name>" } } — {} when every name is already plain.`;
}

function checkNames(rooms: PlanRoom[]) {
  return (raw: unknown): Record<string, string> | string => {
    const renames = Object.fromEntries(Object.entries(obj(obj(raw).renames)).map(([k, v]) => [k, str(v)]).filter(([k, v]) => v && v !== k && rooms.some(r => r.name === k)));
    const after = rooms.map(r => renames[r.name] ?? r.name);
    return new Set(after).size === after.length ? renames : 'Two rooms would end up with the same name — keep every name unique (add a letter or a word).';
  };
}

/** The plan with poetic names made plain — everywhere a name is used. A failed call leaves the names as they are. */
export async function plainNames(c: StageContext, rooms: PlanRoom[], a: StoryProviderAdapter, onToken: (t: string) => void, progress: Progress): Promise<PlanRoom[]> {
  progress('Naming the rooms…');
  const renames = await focused('manifest names', a, onToken, namesPrompt(c, rooms), checkNames(rooms)) ?? {};
  const to = (n: string) => renames[n] ?? n;
  return rooms.map(r => ({ ...r, name: to(r.name), connectsTo: r.connectsTo.map(to), ...(r.stairsTo ? { stairsTo: to(r.stairsTo) } : {}) }));
}

/** One line per room — what later stages see of the plan. */
export const planLines = (rooms: PlanRoom[]) => rooms.map(r => `- ${r.name}${r.role ? ` (${r.role})` : ''}${r.phase !== 'between' ? ` {${r.phase}}` : ''}${r.floor ? ` [floor ${r.floor}]` : ''}${r.isStairwell ? ' [stairwell]' : r.isHallway ? ' [hallway]' : ''}: ${r.purpose} Opens onto: ${[...r.connectsTo, ...r.stairsTo ? [`${r.stairsTo} (stairs)`] : []].join(', ') || 'nothing'}.`).join('\n');

/** Every connection once, as an unordered pair. */
export function connections(rooms: PlanRoom[]): [string, string][] {
  const seen = new Set<string>();
  const out: [string, string][] = [];
  for (const r of rooms) for (const n of r.connectsTo) {
    const k = [r.name, n].sort().join('\u0000');
    if (rooms.some(o => o.name === n) && !seen.has(k)) { seen.add(k); out.push([r.name, n]); }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- C

function doorsPrompt(c: StageContext, s: Skeleton, rooms: PlanRoom[]): string {
  return `${stageContext(c)}
The story:
${threadLines(s)}
The floor plan:
${planLines(rooms)}

YOUR JOB: what stands in each connection between two rooms. These are every connection — decide each one:
${connections(rooms).map(([a, b]) => `- ${a} — ${b}`).join('\n')}

Return ONLY JSON:
{ "doors": [{
  "between": ["room name", "room name"],
  "state": "none|open|closed|locked — none: no door at all, an open way through (a passage, a hallway opening onto its rooms, open ground). open: a door standing open — as common as a shut one. closed: shut but unlocked. locked: needs \\"key\\".",
  "label": "what this door IS, 2-3 words, shown to the players: 'Cell door', 'Portcullis', 'Iron gate', 'Trapdoor'. Omit for a plain wooden door or for none.",
  "barred": "boolean — true when it can be seen through while shut (bars, a grille, a gate). Omit for a solid door.",
  "lockpickDC": "number 10-20 — locked only: the Thieves' Tools DC, scaled to how sturdy and important it is.",
  "key": { "item": "locked only — the key as it would be listed when found, a few words", "room": "the EXACT name of the room it lies in" }
}] }

Put a door wherever a real place would have one and "none" where it wouldn't. Locked doors make a map worth exploring — a locked door whose key lies elsewhere turns a straight walk into a search. Use a few where the place and story make sense of them; the story's goals do NOT all need to be locked away. A key's room must be reachable from the entrance WITHOUT passing this same door, and never behind a second lock whose own key sits behind this one.`;
}

/** The plan's rooms with these doors on them, and each key as a loot entry of its own in its room (named after the
 * key — the engine's, so a locked door always has a real key to point at). */
export function withDoors(rooms: PlanRoom[], doors: DoorPlan[]): ManifestRoom[] {
  // Two locks whose keys read alike ("an iron key") would share one loot name and open each other: each says its door.
  const named = new Map<DoorPlan, string>();
  for (const d of doors.filter(x => x.key)) named.set(d, keyName(d.key!.item));
  for (const d of named.keys()) if ([...named.values()].filter(n => n === keyName(d.key!.item)).length > 1) named.set(d, `${keyName(d.key!.item)} (${d.between[1]})`);
  const keyName_ = (d: DoorPlan) => named.get(d)!;
  return rooms.map(r => ({
    name: r.name, size: r.size, connectsTo: r.connectsTo,
    doors: doors.filter(d => d.between[0] === r.name).map(d => ({ toRoom: d.between[1], state: d.state, ...(d.label ? { label: d.label } : {}), ...(d.barred ? { barred: true } : {}), ...(d.key ? { keyName: keyName_(d), lockpickDC: d.lockpickDC ?? 15 } : {}) })),
    loot: doors.filter(d => d.key?.room === r.name).map(d => ({ name: keyName_(d), hideDC: -99, contents: [d.key!.item] })),
    ...(r.role ? { role: r.role } : {}), ...(r.stairsTo ? { stairsTo: r.stairsTo } : {}), ...(r.isStairwell ? { isStairwell: true } : {}),
  }));
}
const keyName = (item: string) => item.replace(/^(a|an|the)\s+/i, '').replace(/^./, ch => ch.toUpperCase());

function checkDoors(rooms: PlanRoom[]) {
  return (raw: unknown): DoorPlan[] | string => {
    const found: string[] = [];
    const names = new Set(rooms.map(r => r.name));
    const want = new Map(connections(rooms).map(p => [[...p].sort().join('\u0000'), p] as const));
    const doors: DoorPlan[] = [];
    for (const d of list<Record<string, unknown>>(obj(raw).doors)) {
      const between = list<unknown>(d.between).map(str);
      const k = [...between].sort().join('\u0000');
      const pair = want.get(k);
      if (!pair) { found.push(`${between.join(' — ')} is not a connection on the plan.`); continue; }
      want.delete(k);
      const state = (['none', 'open', 'closed', 'locked'] as const).find(s => s === d.state) ?? 'closed';
      const key = obj(d.key);
      if (state === 'locked' && (!str(key.item) || !names.has(str(key.room)))) { found.push(`The locked door ${pair.join(' — ')} needs a "key" with an item and a real room.`); continue; }
      doors.push({
        between: pair, state,
        ...(str(d.label) && state !== 'none' ? { label: str(d.label).slice(0, 40) } : {}),
        ...(d.barred === true && state !== 'none' ? { barred: true } : {}),
        ...(state === 'locked' ? { key: { item: str(key.item), room: str(key.room) }, lockpickDC: typeof d.lockpickDC === 'number' ? Math.max(10, Math.min(20, Math.round(d.lockpickDC))) : 15 } : {}),
      });
    }
    for (const pair of want.values()) found.push(`No decision for ${pair.join(' — ')}.`);
    // A lock the walk from the entrance can't open is a wall — dropUnreachableLocks finds it.
    const opened = dropUnreachableLocks(withDoors(rooms, doors)).flatMap(r => (r.doors ?? []).filter(d => d.state === 'locked').map(d => `${r.name}|${d.toRoom}`));
    for (const d of doors.filter(d => d.state === 'locked' && !opened.includes(d.between.join('|')))) found.push(`The key to ${d.between.join(' — ')} (in ${d.key!.room}) can't be reached without passing that lock.`);
    return gaps(found) ?? doors;
  };
}

export const writeDoors = (c: StageContext, s: Skeleton, rooms: PlanRoom[], a: StoryProviderAdapter, onToken: (t: string) => void, progress: Progress) => {
  progress('Hanging the doors…');
  return connections(rooms).length ? focused('manifest doors', a, onToken, doorsPrompt(c, s, rooms), checkDoors(rooms)) : Promise.resolve([]);
};

// ---------------------------------------------------------------------------------------------------------------- D

function placementPrompt(c: StageContext, s: Skeleton, phases: PhaseDesign[], rooms: PlanRoom[], doors: DoorPlan[], roster: RosterVariant[]): string {
  const locked = doors.filter(d => d.state === 'locked').map(d => `- ${d.between.join(' — ')} is locked; its key lies in ${d.key!.room}`);
  const searched = s.leads.filter(l => l.carrier === 'search');
  return `${stageContext(c)}
The story:
${threadLines(s)}
The floor plan:
${planLines(rooms)}${locked.length ? `\n${locked.join('\n')}` : ''}
${phases.length ? `The phases of the adventure ({phase} on each room above):\n${phaseLines(phases)}\n${phases.filter(p => p.cast.length).map(p => `Belongs to the ${p.id} phase: ${p.cast.join(', ')}`).join('\n')}\n` : ''}
YOUR JOB: put everyone and everything where it belongs, and decide what each room holds — a fight, treasure, a trap.
Place each of these in a room, by id:
${castLines(s)}${searched.map(l => `\n- ${l.id}: a search turns up "${l.note}"`).join('')}

Return ONLY JSON:
{
  "place": { "<id>": "EXACT room name" },
  "rooms": { "<EXACT room name>": { "encounter": "none|low|moderate|high|deadly", "variants": ["the ids of the kinds below found here — none for a room without a fight"], "reason": "optional, one sentence — why they are here, when the story gives one", "treasure": "none|minor|major", "trap": "boolean", "note": "one sentence — who or what besides the story's cast is in this room, or why it is empty" } }
}

Where things go: each in its phase's rooms, where the story would keep it — a captive somewhere guarded, a relic where it is worshipped or hidden, a creature that arrives later where it would come from. A lead (a written thing, someone who talks, a room's search) never sits in the same room as what it points to; spread a thread's leads so different routes through the place reach one. Never put anyone or anything in a stairwell.
Encounters (every room): the fights the place holds besides the story's cast — low (a skirmish), moderate (a real fight), high (dangerous), deadly (it could kill them). The game puts each fight together for whoever comes, from these kinds only — name which are found in each fighting room, 1-3 of them, as the place would mix them:
${roster.map(v => `- ${v.id}: ${v.name} (${v.roles.join(' or ')}, ${v.rank})`).join('\n') || '- none'}
${!roster.length ? 'No room holds a fight: every room is "none".' : c.combat ? `Exactly ${fightCount(rooms, c.combat)} rooms hold a fight; every other room is "none", and the entrance always is.` : 'Many rooms are "none": quiet rooms are what make the fights matter.'} Mix them the way the place would be guarded; never in a stairwell. The boss, unless it arrives later, waits in a climax room, never at or beside the entrance.
Treasure (every room): what is worth taking besides the story's things — minor (a purse, a trinket, a useful tool), major (a real prize, most of all where the climax or reward is). About a third of the rooms hold some.
Traps (every room): true where the place would set one — guarding a way in, a treasure, a lair. A few, not many.`;
}

/** `keep` gets every parsed answer, failed or not — its rooms' fights and treasure, and whoever it put somewhere real. */
function checkPlacement(s: Skeleton, rooms: PlanRoom[], roster: RosterVariant[], keep: (p: Placement) => void) {
  const entrance = rooms.find(r => r.role === 'entrance');
  const nearEntrance = new Set(entrance ? [entrance.name, ...entrance.connectsTo, ...rooms.filter(r => r.connectsTo.includes(entrance.name)).map(r => r.name)] : []);
  return (raw: unknown): Placement | string => {
    const r = obj(raw);
    const found: string[] = [];
    const byName = new Map(rooms.map(x => [x.name, x]));
    const place = Object.fromEntries(Object.entries(obj(r.place)).map(([k, v]) => [k, str(v)]));
    const ids = [...s.creatures.map(x => x.id), ...s.things.map(x => x.id), ...s.leads.filter(l => l.carrier === 'search').map(l => l.id)];
    for (const id of ids) {
      const room = byName.get(place[id] ?? '');
      if (!room) found.push(`"${id}" needs a room (got "${place[id] ?? ''}").`);
      else if (room.isStairwell) found.push(`"${id}" is in stairwell "${room.name}" — never a stairwell.`);
    }
    for (const l of s.leads) {
      const from = place[l.carrier === 'search' ? l.id : l.carrier], to = place[l.pointsTo];
      if (from && from === to) found.push(`Lead "${l.id}" sits in "${from}" with what it points to (${l.pointsTo}) — move one.`);
    }
    const boss = s.creatures.find(x => x.isBoss && !x.appears);
    if (boss && nearEntrance.has(place[boss.id] ?? '')) found.push(`The boss "${boss.id}" waits at or beside the entrance (${place[boss.id]}) — put it deeper in, where the climax is.`);
    const slots = obj(r.rooms);
    const way = rooms.filter(x => x.phase === 'entrance' || x.role === 'entrance');
    const guarded = way.some(x => { const slot = obj(slots[x.name]); return (slot.encounter && slot.encounter !== 'none') || slot.trap === true || s.creatures.some(c => place[c.id] === x.name && !c.appears); });
    if (way.length && !guarded) found.push(`The way in (${way.map(x => x.name).join(', ')}) is unguarded — give it a fight, a trap, or one of the story's creatures, as its entrance phase says.`);
    if (rooms.length >= 6 && !rooms.some(x => obj(slots[x.name]).trap === true && !x.isStairwell)) found.push('No room has a trap — set at least one where the place would guard something (a way in, a treasure, a lair).');
    const out: Placement['rooms'] = {};
    for (const room of rooms) {
      const slot = obj(slots[room.name]);
      const bare = room.isStairwell;
      const encounter = bare || !roster.length ? 'none' : ENCOUNTER_TIERS.find(e => e === slot.encounter) ?? 'none';
      // The kinds it names that the roster has; a fight naming none gets the whole roster to choose from.
      const named = list<unknown>(slot.variants).flatMap(v => roster.filter(r => r.id === v).map(r => r.id));
      out[room.name] = { encounter, ...(encounter !== 'none' ? { variants: named.length ? [...new Set(named)] : roster.map(r => r.id) } : {}), ...(encounter !== 'none' && str(slot.reason) ? { reason: str(slot.reason) } : {}), treasure: bare ? 'none' : TREASURES.find(t => t === slot.treasure) ?? 'none', trap: !bare && slot.trap === true, ...(str(slot.note) ? { note: str(slot.note) } : {}) };
    }
    keep({ place: Object.fromEntries(Object.entries(place).filter(([, v]) => byName.has(v) && !byName.get(v)!.isStairwell)), rooms: out });
    return gaps(found) ?? { place, rooms: out };
  };
}

export async function writePlacement(c: StageContext, s: Skeleton, phases: PhaseDesign[], rooms: PlanRoom[], doors: DoorPlan[], roster: RosterVariant[], a: StoryProviderAdapter, onToken: (t: string) => void, progress: Progress): Promise<Placement> {
  progress('Placing the cast…');
  let last: Placement | undefined;
  const placement = await focused('manifest placement', a, onToken, placementPrompt(c, s, phases, rooms, doors, roster), checkPlacement(s, rooms, roster, p => { last = p; })) ?? fallbackPlacement(s, rooms, last);
  if (c.combat && roster.length) fitCombat(rooms, placement.rooms, c.combat, roster);
  return placement;
}

/** The rooms that can hold a fight: not the entrance (the party's starting room), not a stairwell. */
const fightable = (rooms: PlanRoom[]) => rooms.filter(r => r.role !== 'entrance' && !r.isStairwell);
export const fightCount = (rooms: PlanRoom[], combat: CrawlCombat) => Math.round(fightable(rooms).length * CRAWL_COMBAT_SHARE[combat]);

/** A crawl's combat setting, held by the engine whatever the model chose: exactly fightCount rooms hold a fight. Too
 * many — the lightest go quiet first; too few — quiet rooms get a moderate one from the whole roster, in plan order. The
 * entrance never has one. */
export function fitCombat(rooms: PlanRoom[], slots: Placement['rooms'], combat: CrawlCombat, roster: RosterVariant[]): void {
  const slot = (r: PlanRoom) => (slots[r.name] ??= { encounter: 'none', treasure: 'none', trap: false });
  const quiet = (r: PlanRoom) => { const { variants: _v, reason: _r, ...rest } = slot(r); slots[r.name] = { ...rest, encounter: 'none' }; };
  for (const r of rooms.filter(r => !fightable(rooms).includes(r))) quiet(r);
  const open = fightable(rooms), want = fightCount(rooms, combat);
  const fights = open.filter(r => slot(r).encounter !== 'none').sort((a, b) => ENCOUNTER_TIERS.indexOf(slot(a).encounter) - ENCOUNTER_TIERS.indexOf(slot(b).encounter));
  for (const r of fights.slice(0, Math.max(0, fights.length - want))) quiet(r);
  for (const r of open.filter(r => slot(r).encounter === 'none').slice(0, Math.max(0, want - fights.length))) slots[r.name] = { ...slot(r), encounter: 'moderate', variants: roster.map(v => v.id) };
}

/** When placement fails: its last answer as it stands — every room's fights, treasure and traps kept, a lead beside what
 * it points to left there, anyone it put nowhere real left out, the boss put in a climax room (else the last) if it was.
 * No answer at all: the cast spread over the rooms that can hold them, no fights, treasure or traps added. */
export function fallbackPlacement(s: Skeleton, rooms: PlanRoom[], last?: Placement): Placement {
  const usable = rooms.filter(r => !r.isStairwell && r.role !== 'entrance');
  const pool = usable.length ? usable : rooms;
  const ids = [...s.creatures.map(x => x.id), ...s.things.map(x => x.id), ...s.leads.filter(l => l.carrier === 'search').map(l => l.id)];
  const boss = s.creatures.find(x => x.isBoss)?.id;
  const lair = pool.find(r => r.phase === 'climax') ?? pool[pool.length - 1];
  if (last) return { place: { ...(boss ? { [boss]: lair!.name } : {}), ...last.place }, rooms: last.rooms };
  return {
    place: Object.fromEntries(ids.map((id, i) => [id, (id === boss ? lair : pool[i % pool.length])!.name])),
    rooms: Object.fromEntries(rooms.map(r => [r.name, { encounter: 'none' as const, treasure: 'none' as const, trap: false }])),
  };
}

// ---------------------------------------------------------------------------------------------------------------- E

/** One room as its own three members see it: what it is, what's around it, what the story has put in it. */
export interface RoomBrief extends RoomSlot {
  room: PlanRoom; doors: DoorPlan[];
  creatures: CastCreature[]; things: CastThing[]; searches: CastLead[];
  /** The phase this room serves, as designed. */
  phase?: PhaseDesign;
  /** Every other room's signature — images this room must not reuse. */
  elsewhere: string[];
  /** Phrases other rooms already used — set on a rewrite (rewriteRepeats). */
  avoid?: string[];
  /** What a search of this room finds (its loot, written before its prose) — never shown in the prose. */
  hidden?: string[];
  /** The story's things placed in other rooms — remembered here, never lying here. */
  thingsElsewhere?: string[];
}

function briefLines(b: RoomBrief, s: Skeleton): string {
  const r = b.room;
  const exits = b.doors.map(d => { const other = d.between[0] === r.name ? d.between[1] : d.between[0]; return `${other}${d.state === 'none' ? ' (open way)' : ` (${d.label ?? 'door'}, ${d.state})`}`; });
  const story = s.threads.filter(t => [...b.creatures.map(x => x.thread), ...b.things.map(x => x.thread), ...b.searches.map(x => x.thread)].includes(t.id));
  return `THE ROOM: ${r.name} — ${r.size}${r.exposure ? `, ${r.exposure}` : ''}${r.floor ? `, floor ${r.floor}` : ''}${r.isHallway ? ', a hallway' : ''}${r.isStairwell ? ', a stairwell' : ''}${r.role ? `, the ${r.role}` : ''}.
What it is: ${r.purpose}
${r.signature ? `What it is remembered by: ${r.signature}\n` : ''}${b.phase ? `The phase of the adventure it serves — ${PHASES.find(p => p.id === b.phase!.id)!.name}: ${b.phase.concept} ${b.phase.plays}\n` : ''}Leads to: ${exits.join(', ') || 'nothing else'}.
${b.creatures.length ? `The story's own here (already written — never write them again): ${b.creatures.map(x => `${x.name}${x.appears ? ' (arrives later)' : ''}`).join(', ')}.\n` : ''}${b.things.length ? `The story's things here: ${b.things.map(x => x.item).join('; ')}.\n` : ''}${b.searches.length ? `A close search here shows: ${b.searches.map(x => x.note).join(' ')}\n` : ''}${b.note ? `Also here: ${b.note}\n` : ''}${story.length ? `The threads it touches: ${story.map(t => `${t.name} — ${t.premise}`).join(' ')}\n` : ''}`;
}

// Every room's writer reads the whole scenario, so each posted its rules on a sign of its own — the same notice in four
// rooms in a row (get-famous-or-die-trying 2026-10-26). The party already knows the scenario.
const NO_PREMISE = 'The party already knows the scenario above: never restate it, its rules or its terms on a sign, notice, plaque, inscription or document here unless this room\'s brief puts that thing here.';
// A repeat other rooms already show: dropped, not reworded — a reworded notice is still the same notice.
const avoidLine = (avoid?: string[]) => avoid?.length ? `Other rooms already show these — leave out whatever says them here (the sign, notice, inscription or document itself), never reword it: ${avoid.map(x => `"${x}"`).join('; ')}.\n` : '';

function prosePrompt(c: StageContext, s: Skeleton, b: RoomBrief): string {
  return `${stageContext(c)}
${briefLines(b, s)}
YOUR JOB: how this one room reads to the party — what they see, hear and smell, and what a careful search finds.

Return ONLY JSON:
{
  "description": "1-2 sentences, read aloud the moment a party first steps in. Evocative, sensory, scene-setting, specific to THIS room. It may place a notable door or gate by what it leads to. Never mention who is present or what they do — it is shown the same whoever enters, whenever. Nothing in it moves, acts, watches or breathes: creatures are placed separately and may already be gone.",
  "dressing": ["2-5 short details, always visible the instant they enter — what the senses meet and what use and time have left, each one a plain sentence about THIS room, nowhere else. Only what a glance shows: never what moving, lifting or opening something would reveal, and never where a hidden or covered way leads — the party finds that themselves"],
  "spotlight": ["0-2 of your dressing entries, copied word for word, where the party's eyes should go — what pushes the story forward or hints at this room's secret (the sign of a way onward, a mark of what happened here) — the hint, never what it hides. As few as possible; none when nothing here earns it. Never ordinary furniture."],
  "hiddenDressing": [{ "text": "0-2 details only a hard search notices — something this room's own past left behind. Not loot, not a trap.", "hideDC": 14 }]
}

Build the description around what the room is remembered by, and open on that — never on the party's arrival ("As you step into…", "You enter…"), which every other room would share. Other rooms of this place already carry these images — never reuse them or their motifs here: ${b.elsewhere.join('; ') || 'none'}.
${b.things.length || b.hidden?.length ? `A search here finds ${[...new Set([...b.things.map(x => x.item), ...b.hidden ?? []])].join('; ')} — never name or show any of it, or what holds it, in the description or dressing. ` : ''}${avoidLine(b.avoid)}${b.thingsElsewhere?.length ? `Kept in other rooms: ${b.thingsElsewhere.join('; ')} — this room may remember them or bear their marks, but none of them is here, hidden or not. ` : ''}${NO_PREMISE} The description and dressing are shown together: no dressing entry restates the description, and no two repeat each other. Dressing never implies a person, faction, event or plot thread that isn't in the story or lore above — a dangling hint misleads the players. ${b.room.isHallway || b.room.isStairwell ? 'A passage needs less: 1-2 dressing entries.' : ''}`;
}

/** A story thing as text names it: "the Applause Axe (silver-painted stage weapon)" → "applause axe". */
export const thingKey = (item: string) => item.replace(/^(a|an|the)\s+/i, '').split(/[(,–—]/)[0]!.trim().toLowerCase();

function checkProse(b: RoomBrief) {
  return (raw: unknown): RoomProse | string => {
    const r = obj(raw);
    const found: string[] = [];
    const description = str(r.description);
    if (!description) found.push('Write the "description".');
    const dressing = list<unknown>(r.dressing).map(str).filter(Boolean);
    const passage = b.room.isHallway || b.room.isStairwell;
    if (dressing.length < (passage ? 1 : 2)) found.push(`Write ${passage ? '1-2' : '2-5'} "dressing" entries.`);
    if (new Set(dressing.map(d => d.toLowerCase())).size !== dressing.length) found.push('Two dressing entries repeat each other.');
    if (dressing.some(d => /^[a-z ]{2,20}:\s/i.test(d))) found.push('Write each dressing entry as a plain sentence, never "label: detail".');
    // Clear before clever: a place is never hunted, stalked or lurked (clearProse.ts).
    const vague = placeAsObject([description, ...dressing, ...list<unknown>(r.hiddenDressing).map(h => str(obj(h).text))].join(' '));
    if (vague.length) found.push(`"${vague.join('", "')}" makes a place the target — say plainly what does what, and where.`);
    // What a search finds never shows: a dressing entry naming it is dropped, a description naming it is written again.
    const finds = [...b.things.map(x => x.item), ...b.hidden ?? []].map(t => t.replace(/^(a|an|the)\s+/i, '').toLowerCase());
    const names = (t: string) => finds.find(f => t.toLowerCase().includes(f));
    const named = names(description);
    if (named) found.push(`"${named}" is found by searching — take it out of the description.`);
    const kept = dressing.filter(d => !names(d));
    // Copied, never written apart: two sentences about the same thing read as two things (a spotlit detail, then the same
    // detail again in the dressing). One that isn't a kept dressing entry is dropped.
    const spotlight = list<unknown>(r.spotlight).map(str).filter(x => kept.includes(x)).slice(0, 2);
    // A hard search here never turns up a story thing another room holds (the Foyer "found" the axe the Ballroom holds —
    // get-famous-or-die-trying generation, 2026-10-27): such a hidden detail is dropped.
    const away = (b.thingsElsewhere ?? []).map(thingKey).filter(Boolean);
    const hiddenDressing = list<unknown>(r.hiddenDressing).filter(h => !away.some(k => str(obj(h).text).toLowerCase().includes(k)));
    return gaps(found) ?? { description, ...(spotlight.length ? { spotlight } : {}), dressing: kept, hiddenDressing };
  };
}

function contentsPrompt(c: StageContext, s: Skeleton, b: RoomBrief): string {
  return `${stageContext(c)}
${briefLines(b, s)}
YOUR JOB: what this one room holds — its traps and loot. Never creatures: the game places them.
${b.treasure === 'none' ? 'No treasure here beyond the story\'s things.' : b.treasure === 'minor' ? 'Minor treasure: one or two loot entries — a purse, a trinket, a useful tool.' : 'Major treasure: a real prize — coin in quantity, a fine item, something worth the danger.'}
${b.trap ? 'A trap guards something here — write one.' : 'No trap here.'}

Return ONLY JSON:
{
  "traps": [{
    "name": "pure sensory description of the trap — NEVER a DC, a skill or how to beat it ('a swollen door with a rusted latch', never 'a swollen door (DC 14 Athletics)')",
    "hideDC": 14,
    "kind": "damage|seal — damage hurts whoever sets it off (a blade, darts, a fall). seal deals no damage: a door slams shut, a passage collapses, an alarm sounds — worked around, not survived.",
    "saveAbility": "str|dex|con|int|wis|cha — damage only", "dc": "number — damage only, the save DC", "damageFormula": "e.g. '2d10' — damage only, scaled to the party's level", "damageType": "e.g. Piercing — damage only",
    "escapeSkill": "e.g. Athletics — seal only", "escapeDC": "number — seal only",
    "disarmDC": "number 10-20 — the Thieves' Tools DC to neutralise it first"
  }],
  "loot": [{ "name": "the container or where it's found ('Iron-bound Chest', 'Loose Floorboard', 'Writing Desk')", "hideDC": 8, "contents": ["1-3 specific items actually inside, a few words each — name a letter or notice, never copy out its text. Coins are their own entry: a number, the metal, then the marker — '8 silver pieces (sp)'; only coins get a marker ('a gold chain worth 50 gp' is an item). Never the container itself."] }]
}

${avoidLine(b.avoid)}${NO_PREMISE} ${b.things.length ? `The story's things here (${b.things.map(x => `"${x.item}"`).join(', ')}) each go in a loot entry's "contents", word for word, in a container that fits where it would be kept. ` : ''}Omit "traps" and "loot" when the room has none — not every room needs them. Loot is only what a hand can pick up and carry off, never something fixed in place. Most traps are "seal": an obstacle makes better play than a damage roll. hideDC runs 1-22 (higher = harder to spot), scaled to how well it is hidden.${b.room.isStairwell ? ' This is a stairwell: it holds nothing — answer {}.' : ''}`;
}

export const mentions = (contents: string[], item: string) => contents.some(x => x.toLowerCase().includes(item.toLowerCase()) || item.toLowerCase().includes(x.toLowerCase()));

function checkContents(b: RoomBrief) {
  return (raw: unknown): RoomContents | string => {
    const r = obj(raw);
    const loot = list<Record<string, unknown>>(r.loot).filter(l => str(l.name));
    const all = loot.flatMap(l => list<unknown>(l.contents).map(str));
    const missing = b.things.filter(t => !mentions(all, t.item));
    const found: string[] = [];
    if (missing.length) found.push(`Put ${missing.map(t => `"${t.item}"`).join(', ')} word for word in a loot entry's "contents".`);
    if (b.treasure !== 'none' && loot.filter(l => !b.things.some(t => mentions(list<unknown>(l.contents).map(str), t.item))).length === 0) found.push(`This room holds ${b.treasure} treasure — write at least one loot entry for it besides the story's things.`);
    if (b.trap && !list(r.traps).length) found.push('A trap belongs here — write it in "traps".');
    // The find line reads "<name>: <contents>" — a sentence of a name told where the thing sat and what it was all over again
    // ("Brass Bell Frame Directly Above the Iron Gates…: Dawn Bell above the front gates", Fame 2026-10-28).
    const wordy = loot.filter(l => str(l.name).split(/\s+/).length > 5).map(l => `"${str(l.name)}"`);
    if (wordy.length) found.push(`Name each loot entry by what holds it in 1-4 words ('Writing Desk', 'Loose Floorboard'), never a sentence about where it sits: ${wordy.join(', ')}.`);
    return found.length ? gaps(found)! : contentsAsWritten(b, raw);
  };
}

/** A room's contents as the model wrote them, gaps and all — what a failed contents member still leaves: its traps,
 * and the loot it did write (a story thing it left out is placed loose by manifest.ts). A room lost them all when
 * the member failed twice (the Ballroom, get-famous-or-die-trying generation 2026-10-27). */
function contentsAsWritten(b: RoomBrief, raw: unknown): RoomContents {
  const r = obj(raw);
  return { traps: list(r.traps), loot: list<Record<string, unknown>>(r.loot).filter(l => str(l.name)) };
}

function furnishingPrompt(c: StageContext, s: Skeleton, b: RoomBrief): string {
  return `${stageContext(c)}
${briefLines(b, s)}
YOUR JOB: the KINDS of furniture this one room needs, and whether its air is notable.

Return ONLY JSON:
{
  "propCategories": "string[] — from: ${FLOOR_PROP_CATEGORIES.join('|')}. Which KINDS of furniture and decor a real room of this type has, not the objects (those are chosen later): a diner is [\\"seating\\",\\"surface\\",\\"appliance\\",\\"cooking\\"], a walk-in freezer [\\"storage\\",\\"container\\",\\"machinery\\"], a barracks [\\"bedding\\",\\"storage\\",\\"lighting\\"]. Every category it would have and no more; [] for a room that really is bare (a stripped corridor, a collapsed passage).",
  "environmentVfx": [{ "kind": "fog|embers|motes — the room's own air. fog: mist, damp haze, steam or smoke hanging in it. embers: sparks rising off fire or something burning. motes: small glowing specks — fireflies, spores, dust in light, drifting magic. Never rain or snow: the game draws the sky's weather itself.", "color": "#rrggbb — omit for the natural colour", "intensity": "0-1", "speed": "0-1", "opacity": "0-1", "direction": "degrees, 0 = drifting east, 90 = south", "scale": "0-1" }]
}

"environmentVfx" is [] for most rooms — only when the air itself is a notable part of the room.${b.room.isStairwell ? ' This is a stairwell: answer {"propCategories": [], "environmentVfx": []}.' : ''}`;
}

export const writeProse = (c: StageContext, s: Skeleton, b: RoomBrief, a: StoryProviderAdapter, onToken: (t: string) => void) =>
  focused(`manifest prose (${b.room.name})`, a, onToken, prosePrompt(c, s, b), checkProse(b));
export const writeContents = (c: StageContext, s: Skeleton, b: RoomBrief, a: StoryProviderAdapter, onToken: (t: string) => void) =>
  focused(`manifest contents (${b.room.name})`, a, onToken, contentsPrompt(c, s, b), checkContents(b), 2, raw => contentsAsWritten(b, raw));

const STOCK = /^(the|a|an|of|and|in|on|to|with|from|is|it|its|as|you|your|into|at|by)$/;
/** Four-word runs found in the text of three or more rooms — a motif the rooms repeat — mapped to those rooms' indexes.
 * A run of nothing but small words ("as you step into" excepted: it opens a read-aloud) is not a motif. */
export function repeatedPhrases(texts: string[][]): Map<string, number[]> {
  const seenIn = new Map<string, Set<number>>();
  texts.forEach((t, i) => { const w = t.join(' ').toLowerCase().match(/[a-z']+/g) ?? []; for (let j = 0; j + 4 <= w.length; j++) { const k = w.slice(j, j + 4).join(' '); (seenIn.get(k) ?? seenIn.set(k, new Set()).get(k)!).add(i); } });
  return new Map([...seenIn].filter(([k, set]) => set.size >= 3 && k.split(' ').filter(x => !STOCK.test(x)).length >= 2).map(([k, set]) => [k, [...set]]));
}

/** Every item a room's loot holds. */
export const lootItems = (contents: RoomContents | null) => (contents?.loot ?? []).flatMap(l => list<unknown>(l.contents).map(str)).filter(Boolean);

/** The room's three members, side by side. A member that fails leaves its part of the room out. */
export async function writeRoom(c: StageContext, s: Skeleton, b: RoomBrief, a: StoryProviderAdapter, onToken: (t: string) => void) {
  const job = (what: string) => `manifest ${what} (${b.room.name})`;
  // Contents before prose: written side by side, the prose showed the loot it couldn't see ("a tool roll holds a crowbar,
  // a hammer and rope" in the dressing, and in the tool roll — get-famous-or-die-trying 2026-10-26).
  const [[prose, contents], furnishing] = await Promise.all([
    (b.room.isStairwell ? Promise.resolve(null) : writeContents(c, s, b, a, onToken))
      .then(async contents => [await writeProse(c, s, { ...b, hidden: lootItems(contents) }, a, onToken), contents] as const),
    b.room.isStairwell ? Promise.resolve(null) : focused(job('furnishing'), a, onToken, furnishingPrompt(c, s, b), (raw): RoomFurnishing => obj(raw)),
  ]);
  return { prose, contents, furnishing };
}

// ---------------------------------------------------------------------------------------------------------------- F

function lookPrompt(c: StageContext, rooms: PlanRoom[]): string {
  return `${stageContext(c)}
The floor plan:
${planLines(rooms)}

YOUR JOB: the look of the whole place — its art style, its light, and every room's floor. The "rooms" keys are exactly these names, one each: ${rooms.map(r => `"${r.name}"`).join(', ')}.

Return ONLY JSON:
{
  "theme": "a short lowercase keyword for the overall art style and setting, e.g. high_fantasy. Whatever fits; if nothing does, ${c.themeFallback}.",
  "illumination": "number 0-1 — the light of the ENCLOSED rooms (no daylight; the game lights open and windowed rooms from the clock). 1.0 = lamps or torches everywhere, 0.9 = bright with a few shadowed corners, 0.7 = well lit with some unlit spots, 0.55 = scattered torchlight, 0.4 = one flickering light in the dark, 0.2 = moonlight only, 0.05 = a sliver under a door, 0.0 = pitch black. Weigh the place's own light sources and depth and land on the number they imply — don't default to the middle.",
  "rooms": { "<EXACT room name, every room>": {
    "material": "short lowercase key, 1-2 words (wood, cracked-stone, wet-sand) naming the floor, fitting the room's real purpose",
    "materialDescription": "vivid visual description of that floor texture (colour, wear, pattern) for an image generator",
    "materialCategory": "one of: ${MATERIAL_CATEGORIES.join('|')} — its coarse material family"
  } }
}

Rooms that share a floor texture share the EXACT same key and description, word for word — no near-duplicate keys for the same material. At most 16 distinct keys in all.${c.genreBlock}`;
}

/** A room key as the model wrote it, with the plan's annotations ("Gate (entrance) {entrance} [hallway]") taken off. */
const bareKey = (k: string) => k.replace(/\s*[([{][^)\]}]*[)\]}]/g, '').trim().toLowerCase();

function checkLook(rooms: PlanRoom[], keep: (l: Look) => void) {
  return (raw: unknown): Look | string => {
    const r = obj(raw);
    const byKey = new Map(Object.entries(obj(r.rooms)).map(([k, v]) => [bareKey(k), obj(v)]));
    const given: Look['rooms'] = Object.fromEntries(rooms.flatMap(x => { const v = byKey.get(x.name.toLowerCase()); return v && str(v.material) ? [[x.name, v]] : []; }));
    const look = { theme: r.theme, illumination: r.illumination, rooms: given };
    keep(look);
    const missing = rooms.filter(x => !given[x.name]).map(x => x.name);
    if (missing.length) return `Give every room a "material", keyed by its exact name — missing: ${missing.join(', ')}.`;
    const kinds = new Set(rooms.map(x => str(given[x.name]!.material).toLowerCase()));
    if (rooms.length >= 6 && kinds.size < 3) return `Only ${kinds.size} floor material(s) across ${rooms.length} rooms — a real place has more (stone halls, wooden rooms, earth or flagstones outside). Use at least 3.`;
    return look;
  };
}

/** The look. When every try has gaps, the last try's floors are kept and a room still without one takes the place's
 * most common floor — a floor is never worth losing the whole look over. */
export async function writeLook(c: StageContext, rooms: PlanRoom[], a: StoryProviderAdapter, onToken: (t: string) => void): Promise<Look | null> {
  let best: Look | null = null;
  const size = (l: Look | null) => l ? Object.keys(l.rooms).length : -1;
  const look = await focused('manifest look', a, onToken, lookPrompt(c, rooms), checkLook(rooms, l => { if (size(l) >= size(best)) best = l; })) ?? best;
  if (!look) return null;
  const counts = new Map<string, number>();
  for (const v of Object.values(look.rooms)) counts.set(str(v.material), (counts.get(str(v.material)) ?? 0) + 1);
  const common = [...counts].sort((x, y) => y[1] - x[1])[0]?.[0];
  const sample = common ? Object.values(look.rooms).find(v => str(v.material) === common) : undefined;
  return sample ? { ...look, rooms: Object.fromEntries(rooms.map(x => [x.name, look.rooms[x.name] ?? sample])) } : look;
}

// ---------------------------------------------------------------------------------------------------------------- G

function factsPrompt(c: StageContext, s: Skeleton, rooms: ManifestRoom[]): string {
  const placed = rooms.flatMap(r => [
    ...(r.creatures ?? []).map(x => `- creature "${x.name}" in ${r.name}${(x as { appears?: string }).appears ? ` (arrives at milestone ${(x as { appears?: string }).appears})` : ''}`),
    ...(r.loot ?? []).map(l => `- loot "${l.name}" in ${r.name}, holding: ${(l.contents ?? []).join('; ')}`),
    ...(r.traps ?? []).map(t => `- trap "${t.name}" in ${r.name}`),
  ]);
  return `${stageContext(c)}
The threads:
${s.threads.map(t => `- ${t.id} — ${t.name}: ${t.premise}\n  milestones:\n${t.milestones.map(m => `  - ${m.id}: ${m.description}`).join('\n')}${t.opening ? `\n  opening quest: ${t.opening.name} — ${t.opening.description.replace(/\n/g, ' ')}` : ''}`).join('\n')}
The rooms: ${rooms.map(r => `"${r.name}"`).join(', ')}
What is placed in them:
${placed.join('\n')}

YOUR JOB: for each milestone, and each opening quest, the one game event that marks it met — named from the lists above, word for word.

Return ONLY JSON:
{ "milestones": { "<milestone id>": <a fact, or null> }, "openings": { "<thread id>": <a fact> } }

A fact is {"fact": "room_entered|entity_discovered|creature_dead|npc_left|loot_taken|item_held|item_gone|trap_sprung|party_exit", "name": "...", "item": "..."}.
"name" is the EXACT name of a room (room_entered) or of a placed creature, loot or trap (entity_discovered; creature_dead; npc_left — a creature the party gets out; loot_taken; trap_sprung). "item" (item_held — someone picks it up; item_gone — used up, destroyed or given away) is a word or two naming something a loot entry holds. party_exit names nothing.
A milestone is null only when no game event could show it (learning a secret, striking a bargain) — the Director judges those. Every opening needs a fact: the first thing the party sets out to do, done.`;
}

/** A fact as the model meant it: a room named as discovered is entered; a held thing named instead of its container is
 * that container taken. Format, not content. */
function repairFact(raw: unknown, rooms: ManifestRoom[], placed: PlacedNames): unknown {
  const f = obj(raw);
  const name = str(f.name), item = str(f.item);
  if (f.fact === 'entity_discovered' && placed.room.has(name)) return { fact: 'room_entered', name };
  if ((f.fact === 'loot_taken' || f.fact === 'entity_discovered') && !placed.loot.has(name) && !placed.creature.has(name) && !placed.trap.has(name)) {
    const words = [name, item].filter(Boolean).map(x => x.toLowerCase());
    const box = rooms.flatMap(r => r.loot ?? []).find(l => (l.contents ?? []).some(c => words.some(w => c.toLowerCase().includes(w))));
    if (box) return { fact: 'loot_taken', name: box.name };
  }
  return raw;
}

function checkFacts(s: Skeleton, rooms: ManifestRoom[], placed: PlacedNames, keep: (f: Facts) => void) {
  return (raw: unknown): Facts | string => {
    const r = obj(raw);
    const found: string[] = [];
    const milestones: Record<string, unknown> = {}, openings: Record<string, unknown> = {};
    for (const t of s.threads) {
      for (const m of t.milestones) {
        const f = obj(r.milestones)[m.id];
        if (!f) continue;
        const fixed = repairFact(f, rooms, placed);
        if (cleanFact(fixed, placed)) milestones[m.id] = fixed;
        else found.push(`Milestone "${m.id}": ${JSON.stringify(f)} names nothing placed — use an exact name from the lists, or null.`);
      }
      if (!t.opening) continue;
      const fixed = repairFact(obj(r.openings)[t.id], rooms, placed);
      if (cleanFact(fixed, placed)) openings[t.id] = fixed;
      else found.push(`Thread "${t.id}"'s opening needs a fact naming something placed.`);
    }
    keep({ milestones, openings });
    return gaps(found) ?? { milestones, openings };
  };
}

/** The facts. Never fatal: when every try has gaps, the good facts of the last try are kept — the rest are judged. */
export async function writeFacts(c: StageContext, s: Skeleton, rooms: ManifestRoom[], placed: PlacedNames, a: StoryProviderAdapter, onToken: (t: string) => void, progress: Progress): Promise<Facts> {
  progress('Tying the story to the rooms…');
  const count = (f: Facts) => Object.keys(f.milestones).length + Object.keys(f.openings).length;
  // One member per thread, side by side: each sees only its own milestones.
  const each = await Promise.all(s.threads.map(t => {
    const one: Skeleton = { ...s, threads: [t] };
    let best: Facts = { milestones: {}, openings: {} };
    return focused(`manifest facts (${t.id})`, a, onToken, factsPrompt(c, one, rooms), checkFacts(one, rooms, placed, f => { if (count(f) >= count(best)) best = f; })).then(x => x ?? best);
  }));
  return { milestones: Object.assign({}, ...each.map(f => f.milestones)), openings: Object.assign({}, ...each.map(f => f.openings)) };
}
