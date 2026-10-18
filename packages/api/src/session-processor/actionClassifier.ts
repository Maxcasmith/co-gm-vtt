// Two-pass DM, pass one (session.ts, every turn outside a fight): a light classifier reads the speaking player's message and decides
// whether it is a physical action the game carries out itself ("act", with one command) or anything else
// ("other" — the DM handles the line as it always has). Commands name things by id from the scene built here
// from real game state, so the engine acts on them directly (actions.ts). Tested against one pass in
// experiments/jev-intent/compare.ts, which imports the rules, schema and mapping from this file.
import type { ChatPayload, Dungeon } from 'shared';
import { isConsumable, trackOf, trackTown } from 'shared';
import type { ChatMessage, StoryProviderAdapter } from '../providers/index.ts';
import { getPartyGroups, sceneFor, audienceTracks, groupTrack, type ChatAudience } from '../partyGroups.ts';
import { listCharacters, readEntity, readEntityQuestIds, readManifest, readQuestsById, readWorldMap } from '../storage.ts';
import { roomAt } from '../dungeon/index.ts';
import { obstacleBase } from '../dungeon/obstacle.ts';
import { feetToEntity } from '../dungeon/runtime.ts';
import { ensureBoard, parseBoard } from '../missives.ts';
import { settlementOf } from '../worldMap.ts';
import { toSlug } from '../combat/dice.ts';
import { logError } from '../logger.ts';
import { APPROACHES, type Approach } from '../combat/parley.ts';

export type SceneThing =
  | { kind: 'container'; id: string; name: string; contents?: string[] }   // contents listed once known
  | { kind: 'object' | 'board' | 'exit' | 'place' | 'offer' | 'quest' | 'obstacle'; id: string; name: string }
  | { kind: 'person'; id: string; name: string; party?: true };

/** What the classifier is told about the moment: where the speaker is and what they can act on, by id. */
export interface ClassifierScene {
  speaker: string;
  place: string;
  /** The NPC the speaker's group is talking with (TrackScene.conversation). */
  talkingWith?: string;
  here: SceneThing[];
  /** The speaker's own items: id → name. */
  carries: Record<string, string>;
  /** Ids of the carried items the game itself uses up (consumables) — the only ones `use` may name. A key or
   * a torch is narrated by the DM instead (Castle Black: two-pass `use` deleted both). */
  usable: string[];
}

export type ActionCommand = Record<string, string> & { cmd: string };

const SKILLS = ['Acrobatics', 'Animal Handling', 'Arcana', 'Athletics', 'Deception', 'History', 'Insight', 'Intimidation', 'Investigation',
  'Medicine', 'Nature', 'Perception', 'Performance', 'Persuasion', 'Religion', 'Sleight of Hand', 'Stealth', 'Survival'];

export const CLASSIFY_RULES = `You read one player message in a tabletop game and decide whether the game itself carries it out.

"act" — the player, in this message, does one of these physical things right now:
  roll    a skill roll: search or investigate (Investigation), look or listen (Perception), read a person (Insight), recall lore (Arcana / History / Religion / Nature), or a physical feat (Athletics / Acrobatics / Stealth / Sleight of Hand)
  open    open a container or door
  take    pick up, pocket or stash what is in an open container
  grab    pick up a loose thing the scene or chat mentions that no listed container holds (a jar off a shelf, a bone, a candle) — anything small enough to carry, worthless or not
  give    hand one of their own items to someone here
  use     drink, eat or apply one of their own usable items (marked "usable" below) — using anything else (a key in a lock, a torch on something) is "other"
  travel  go through a way out or to a named place
  accept  agree to do a job someone here just offered
  help    assist another party member in what they are doing or about to do — the 2024 Help action: their next check has Advantage. Backing them up, standing over them as they threaten, playing along with their song, keeping watch beside them all count
  recruit ask the one they are talking with to come along and join the party — by Persuasion (asking, offering), Intimidation (threatening) or Deception (lying). Only while talking with someone (said below)
  take    (also) pull a posted notice down — take it from the notices on offer
  read    read or look over a board or a written thing — answer "other" with this one command, so the game master reads it out
"ask" — a question to the game master about what is here, what happened or what they find ("do I find anything?", "does it have anything on it?", "please check whether I've done it"): no commands. Questions never trigger a roll.
"other" — everything else, which the game master handles: talking to characters in the story, complaining, checking, reading or looking at a notice board (the read command above — never a roll), haggling over a price, asking for a quest to be marked done, or anything you are not sure about.

Skills (2024 PHB): Athletics (climb, jump, swim, lift, shove, force); Acrobatics (balance, tumble, keep footing); Sleight of Hand (pick a lock, palm, deft fingerwork); Stealth (sneak, hide); Arcana (magic, runes, spells, arcane lore); History (past events, old records, lineages); Investigation (search, deduce from clues, go through things); Nature (plants, animals' lore, weather, terrain); Religion (gods, rites, holy symbols); Animal Handling (calm, control or read an animal); Insight (read a person's intent, spot a lie); Medicine (treat wounds, stabilise, diagnose); Perception (notice, keep watch, listen); Survival (track, forage, find the way); Deception (lie, bluff); Intimidation (threaten); Performance (music, acting, storytelling to entertain); Persuasion (convince honestly, talk round).

Rules:
- Only what the message itself does. Never add a step they didn't state.
- A message that speaks and also acts (thanks someone, then walks off) is "act" with the command for the act.
- A question to the game master is "ask", even if it mentions an action or a skill — except a request to roll: "I want to make an X check", "make me roll X", "can I roll X on him?" is "act", roll X.
- Setting off somewhere with a question tacked on ("heading to X — you know it?") is "act", travel: the going is the act, the question is talk.
- When in doubt: "other". A wrong "act" is worse than handing the line to the game master.
- Exactly one command for "act": the one physical thing the message does. Shouting, asking or talking alongside it is not a command.
- Only the player's own items, and only the ones the message names.

Examples (other wording than you'll see):
- "Come with us — it isn't safe for you here" (talking with a freed prisoner) → act, recruit by Persuasion
- "You're coming with us, or we leave you for the rats" (talking with someone) → act, recruit by Intimidation
- "I look over the bounty board" → other, read the board (the game master reads the notices out)
- "what does the plaque say?" → ask
- "anything else in here?" → ask
- "I search under the bed" → act, roll Investigation
- "I kick out the rotten beam holding the grate" (a barred way here) → act, roll Athletics at that barred way
- "I help Shifter lift the gate" / "I'll give Cress a hand with that" / "I help her" (a party member) → act, help them
- "Cress should help me" / "can you help me with this?" / "can someone help?" → other (asking for help isn't helping; only the helper's own line is help)
- "I heave the bars up" / "I lever it with the plank" / "I try again" (just tried a barred way) → act, roll Athletics at that barred way
- "I'd like a perception check on that window" → act, roll Perception
- "I'm off to the old mill — anyone know the way?" (the mill is a place or way out here) → act, travel there
- "I grab the coins out of the chest" (open chest) → act, take from the chest
- "I'll take the bottle anyway" (a bottle the game master just described, in no listed container) → act, grab "bottle"
- "I pick up the altar" → other (too big to carry)
- "Fine, I'll track the wolf down for you" (a job just offered) → act, accept that job
- "I rip the wanted poster off the wall and yell for the sheriff" → act, accept that notice — the yelling is talk
- "I'll do it for ten gold instead" → other (the NPC decides the price)

Answer with one JSON object and nothing else — no prose, no markdown:
{"intent": "act" | "ask" | "other", "commands": [ at most one command ]}
Commands, with ids in [brackets] from the scene below ("area" for a roll at nothing in particular):
{"cmd": "roll", "skill": "Investigation", "target": "area"} — forcing, lifting, prying, levering or breaking a barred way or what blocks it is an Athletics roll at the barred way's id (Sleight of Hand for deft work); looking it over is Investigation
{"cmd": "open", "target": "<id>"}
{"cmd": "take", "from": "<container or notice id>"}
{"cmd": "grab", "thing": "<what, in a few words, as the chat describes it>"}
{"cmd": "read", "target": "<board or object id>"}
{"cmd": "give", "item": "<their item id>", "to": "<person id>"}
{"cmd": "use", "item": "<their item id>"}
{"cmd": "travel", "to": "<way out or place id>"}
{"cmd": "accept", "offer": "<offer id>"}
{"cmd": "help", "to": "<party member's person id>"}
{"cmd": "recruit", "approach": "Persuasion|Intimidation|Deception"} — only while talking with someone
"ask" always has "commands": []; "other" has [] or the one read command.`;

const listing = (t: SceneThing) => `${t.name} [${t.id}]${t.kind === 'container' && t.contents ? `, holding ${t.contents.join('; ') || 'nothing'}` : ''}`;

export function sceneText(scene: ClassifierScene): string {
  const list = (...kinds: SceneThing['kind'][]) => scene.here.filter(t => kinds.includes(t.kind)).map(t => `- ${listing(t)}`).join('\n') || '- nothing';
  const has = (kind: SceneThing['kind']) => scene.here.some(t => t.kind === kind);
  return [
    `Place: ${scene.place}`,
    scene.talkingWith ? `${scene.speaker} is talking with ${scene.talkingWith}.` : '',
    `Found here:\n${list('container', 'object', 'board')}`,
    has('offer') ? `Jobs and notices on offer:\n${list('offer')}` : '',
    `Ways out and nearby places:\n${list('exit', 'place')}`,
    has('obstacle') ? `Barred ways here (locked or blocked):\n${list('obstacle')}` : '',
    `People here:\n${list('person')}`,
    has('quest') ? `The party's quests:\n${list('quest')}` : '',
    `${scene.speaker} carries: ${Object.entries(scene.carries).map(([id, n]) => `${n} [${id}]${scene.usable.includes(id) ? ' (usable)' : ''}`).join(', ') || 'nothing'}`,
  ].filter(Boolean).join('\n\n');
}

/** The forced answer: intent first, then one command whose ids exist in the scene. Every intention the model
 * might reach gets a legal slot — with a board reading or a notice taken off a board blocked, the decoder fell
 * through to whatever was left ("give the longsword to the stablehand"); `fromClassifier` maps them back. The
 * skill command is "roll": a player's "I check the board" pulled the model onto a command named check. */
export function classifierSchema(scene: ClassifierScene) {
  const ids = (...kinds: SceneThing['kind'][]) => scene.here.filter(t => kinds.includes(t.kind)).map(t => t.id);
  const items = Object.keys(scene.carries);
  const variant = (cmd: string, fields: Record<string, string[]>) => Object.values(fields).every(v => v.length)
    ? [{ type: 'object', properties: { cmd: { const: cmd }, ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { enum: v }])) }, required: ['cmd', ...Object.keys(fields)], additionalProperties: false }]
    : [];
  return {
    type: 'object',
    properties: {
      intent: { enum: ['act', 'ask', 'other'] },
      commands: { type: 'array', maxItems: 1, items: { oneOf: [
        // A roll is aimed at the area, a thing, a way out or a person — never a board, notice or quest.
        ...variant('roll', { skill: SKILLS, target: ['area', ...ids('container', 'object', 'exit', 'person', 'obstacle')] }),
        ...variant('open', { target: ids('container', 'exit') }),
        ...variant('take', { from: ids('container', 'offer') }),
        { type: 'object', properties: { cmd: { const: 'grab' }, thing: { type: 'string' } }, required: ['cmd', 'thing'], additionalProperties: false },
        ...variant('read', { target: ids('board', 'object') }),
        ...variant('give', { item: items, to: ids('person') }),
        ...variant('use', { item: scene.usable }),
        ...variant('travel', { to: ids('exit', 'place') }),
        ...variant('accept', { offer: ids('offer') }),
        // No skill: 20b named the right one about half the time — the helped one's own roll says which (help.ts).
        ...variant('help', { to: scene.here.filter(t => t.kind === 'person' && t.party).map(t => t.id) }),
        ...(scene.talkingWith ? variant('recruit', { approach: [...APPROACHES] }) : []),
      ] } },
    },
    required: ['intent', 'commands'], additionalProperties: false,
  };
}

/** The classifier's verdict. "act" runs `commands`; otherwise the DM handles the line, told `note` when the
 * classifier saw what it is (reading a board) without it being the game's to carry out. */
export interface ActionVerdict { act: boolean; commands: ActionCommand[]; note?: string; question?: true }

/** The answer back to game commands: a roll is a check, a notice taken off a board is accepted, a read goes to
 * the DM (with a note when it's the missive board). Ids that aren't in the scene (a provider that couldn't force
 * the schema) make it "other". */
export function fromClassifier(scene: ClassifierScene, answer: { intent?: string; commands?: ActionCommand[] }): ActionVerdict {
  const offers = new Set(scene.here.filter(t => t.kind === 'offer').map(t => t.id));
  const known = new Set([...scene.here.map(t => t.id), ...Object.keys(scene.carries), 'area']);
  const commands = (answer.commands ?? []).map((c): ActionCommand =>
    c.cmd === 'roll' ? { ...c, cmd: 'check' }
    : c.cmd === 'take' && offers.has(c.from ?? '') ? { cmd: 'accept', offer: c.from! } : c);
  const valid = commands.every(c => Object.entries(c).every(([k, v]) => k === 'cmd' || k === 'skill' ? true : k === 'thing' ? !!v.trim() : k === 'approach' ? APPROACHES.includes(v as Approach) : known.has(v))
    && (c.cmd !== 'check' || SKILLS.includes(c.skill ?? '')) && (c.cmd !== 'use' || scene.usable.includes(c.item ?? ''))
    && (c.cmd !== 'recruit' || (!!scene.talkingWith && APPROACHES.includes(c.approach as Approach)))
    && (c.cmd !== 'help' || scene.here.some(t => t.id === c.to && t.kind === 'person' && t.party)));
  if (answer.intent === 'ask') return { act: false, commands: [], question: true, note: `${scene.speaker} is asking, not acting: answer the question from what is plainly there and what has happened — no roll, and nothing new found.` };
  const board = commands.find(c => c.cmd === 'read' && scene.here.some(t => t.id === c.target && t.kind === 'board'));
  if (board && valid) return { act: false, commands: [], note: `${scene.speaker} is reading the missive board: read its notices out as the Missive board rules say — each notice in its three-line layout with its own MISSIVE tag.` };
  const act = answer.intent === 'act' && commands.length > 0 && valid && !commands.some(c => c.cmd === 'read');
  return { act, commands: act ? commands : [] };
}

/** The classifier call. Any failure — a refused or unparseable reply, twice — is "other": the DM handles the line. */
export async function classifyAction(provider: StoryProviderAdapter, scene: ClassifierScene, recent: string, said: string): Promise<ActionVerdict> {
  const messages: ChatMessage[] = [{ role: 'user', content: `Recent chat:\n${recent}\n\nThe message to decide — ${scene.speaker}: "${said}"` }];
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const raw = await provider.chat(`${CLASSIFY_RULES}\n\n${sceneText(scene)}`, messages, { name: 'action', schema: classifierSchema(scene) });
      // Providers that can't force the schema may still wrap the object in a fence or a sentence.
      const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
      return fromClassifier(scene, JSON.parse(json) as { intent?: string; commands?: ActionCommand[] });
    } catch (err) {
      if (attempt === 2) logError('actionClassifier:classifyAction', err);
    }
  }
  return { act: false, commands: [] };
}

/** The lines before the player's turn, as text to read rather than a conversation to join. */
export const recentChat = (before: ChatPayload[]) =>
  before.slice(-6).map(m => `${m.senderName}: ${m.text.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n');

const titleCase = (slug: string) => slug.split('-').map(w => (w[0] ?? '').toUpperCase() + w.slice(1)).join(' ');

/** The scene from real game state, by id: in a dungeon, the speaker's room — its discovered loot (with what's
 * known inside), objects and the party standing in the dungeon; in the open world, the group's place, the town's
 * known places, the people in scene, the jobs on offer there and the town's notices. */
export async function buildClassifierScene(cid: string, speaker: string, audience: ChatAudience, dungeon?: Dungeon): Promise<ClassifierScene> {
  const chars = await listCharacters(cid);
  const me = chars.find(c => c.name.trim().toLowerCase() === speaker.trim().toLowerCase());
  const carries = Object.fromEntries((me?.inventory ?? []).map(i => [i.id, i.quantity > 1 ? `${i.name} ×${i.quantity}` : i.name]));
  const usable = (me?.inventory ?? []).filter(isConsumable).map(i => i.id);
  const here: SceneThing[] = [];

  if (dungeon) {
    const pos = dungeon.positions?.[speaker];
    const room = pos ? roomAt(dungeon, pos.gx, pos.gy) : undefined;
    const inRoom = (x: number, y: number) => !!room && x >= room.x && x < room.x + room.width && y >= room.y && y < room.y + room.height;
    for (const e of dungeon.entities) {
      if (!e.discovered || !inRoom(e.x, e.y)) continue;
      if (e.type === 'loot') here.push({ kind: 'container', id: e.id, name: e.name, contents: e.contents ?? [] });
      else if (e.type === 'object') here.push({ kind: 'object', id: e.id, name: e.name });
    }
    // Locked doors and blocking seals in the room or beside the speaker: forcing one is a roll at it (dungeon/obstacle.ts).
    for (const e of dungeon.entities) {
      if (!e.discovered || obstacleBase(e) === undefined || !pos || !(inRoom(e.x, e.y) || feetToEntity(pos, e) <= 10)) continue;
      // What dropped over it is what the players call it ("the portcullis", "the gate").
      const blocker = dungeon.entities.find(t => t.trap?.locksDoorId === e.id && t.trap.sprung)?.name;
      here.push({ kind: 'obstacle', id: e.id, name: `${e.name} (${e.type === 'door' ? 'locked' : 'blocking the way'}${blocker ? ` — ${blocker} has dropped over it` : ''})` });
    }
    for (const c of chars) if (c.name !== me?.name && dungeon.positions?.[c.name]) here.push({ kind: 'person', id: c.id, name: c.name, party: true });
    // A conversation inside a dungeon is the group's scene state, as in the open world — it's what makes `recruit` possible.
    const manifest = await readManifest(cid);
    const talkingWith = manifest ? (await sceneFor(cid, manifest, await audienceTracks(cid, audience))).conversation?.npc : undefined;
    return { speaker, place: room ? `${room.name} (${dungeon.name})` : dungeon.name, ...(talkingWith ? { talkingWith } : {}), here, carries, usable };
  }

  const [manifest, map, groups] = await Promise.all([readManifest(cid), readWorldMap(cid), getPartyGroups(cid)]);
  const tracks = await audienceTracks(cid, audience);
  const scene = manifest ? await sceneFor(cid, manifest, tracks) : null;
  const track = await groupTrack(cid, tracks);
  const placeSlug = scene?.currentLocation ?? null;
  const placeName = (placeSlug && map?.locations[placeSlug]?.name) ?? (placeSlug ? titleCase(placeSlug) : 'open country');

  for (const npc of scene?.npcs ?? []) here.push({ kind: 'person', id: npc, name: titleCase(npc) });
  for (const c of chars) if (c.name !== me?.name && trackOf(groups, c.name) === track) here.push({ kind: 'person', id: c.id, name: c.name, party: true });

  if (map) {
    const town = trackTown(map, track) ?? settlementOf(map, placeSlug);
    for (const [slug, loc] of Object.entries(map.locations)) {
      if (slug !== placeSlug && loc.known && town && slug !== town && settlementOf(map, slug) === town) here.push({ kind: 'place', id: slug, name: loc.name });
    }
    const board = town ? await ensureBoard(cid, map, town) : null;
    if (board) {
      if (board === placeSlug) here.push({ kind: 'board', id: `board:${board}`, name: 'the missive board' });
      for (const m of parseBoard(await readEntity(cid, 'location', board, ['missive-board'])).missives) {
        here.push({ kind: 'offer', id: `notice:${toSlug(m.poster)}`, name: `notice by ${m.poster}: ${m.text} (${m.reward})` });
      }
    }
  }
  // Jobs hooked to this place or the people in it, not yet taken.
  if (placeSlug) {
    const ids = (await Promise.all([readEntityQuestIds(cid, 'location', placeSlug), ...(scene?.npcs ?? []).map(n => readEntityQuestIds(cid, 'npc', n))])).flat();
    for (const q of await readQuestsById(cid, ids)) {
      if (q.status === 'undiscovered') here.push({ kind: 'offer', id: q.id, name: `${q.name}: ${q.description}` });
    }
  }
  return { speaker, place: placeName, ...(scene?.conversation ? { talkingWith: scene.conversation.npc } : {}), here, carries, usable };
}
