// Two-pass DM, pass one (session.ts, every turn outside a fight): a light classifier reads the speaking player's message and decides
// whether it is a physical action the game carries out itself ("act", with its commands) or anything else
// ("other" — the DM handles the line as it always has). Commands name things by id from the scene built here
// from real game state, so the engine acts on them directly (actions.ts). Tested against one pass in
// experiments/jev-intent/compare.ts, which imports the rules, schema and mapping from this file.
import type { ChatPayload, Dungeon } from 'shared';
import { closedDoorCells, hasLineOfSight, isConsumable, isVisibleLocation, trackOf, trackTown, inRoom } from 'shared';
import type { ChatMessage, StoryProviderAdapter } from '../providers/index.ts';
import { getPartyGroups, sceneFor, audienceTracks, groupTrack, type ChatAudience } from '../partyGroups.ts';
import { listCharacters, listEntitySlugs, loadPartyAllies, readEntity, readEntityQuestIds, readManifest, readQuestsById, readWorldMap } from '../storage.ts';
import { roomAt } from '../dungeon/index.ts';
import { obstacleBase } from '../dungeon/obstacle.ts';
import { feetToEntity } from '../dungeon/runtime.ts';
import { puzzleBy } from '../dungeon/puzzle.ts';
import { onPartySide } from '../dungeon/narrateEvents.ts';
import { PLAYER_SIGHT_RADIUS } from '../state.ts';
import { ensureBoard, parseBoard } from '../missives.ts';
import { readEvents } from '@/storyEvents/store.ts';
import { settlementOf } from '../worldMap.ts';
import { toSlug } from '../combat/dice.ts';
import { logError } from '../logger.ts';
import { APPROACHES, type Approach } from '../combat/parley.ts';
import { typeOf } from '@/establishments/index.ts';
import { shopTrades } from '@/shops/state.ts';

export type SceneThing =
  | { kind: 'container'; id: string; name: string; contents?: string[] }   // contents listed once known
  | { kind: 'object' | 'board' | 'exit' | 'place' | 'quest' | 'obstacle'; id: string; name: string }
  /** A job or posted notice; `giver` is who offers it (an NPC slug — a quest's relatedNpc, a notice's poster). */
  | { kind: 'offer'; id: string; name: string; giver?: string }
  /** Someone travelling with the party who isn't a player (a recruited NPC): the one `dismiss` may name. */
  | { kind: 'ally'; id: string; name: string }
  | { kind: 'person'; id: string; name: string; party?: true };

/** What the classifier is told about the moment: where the speaker is and what they can act on, by id. */
export interface ClassifierScene {
  speaker: string;
  place: string;
  /** The NPC the speaker's group is talking with (TrackScene.conversation) — or, in a dungeon with no talk open, the one
   * creature on the party's side in the speaker's sight (`nearby`): who else a "come with me" could be for. */
  talkingWith?: string;
  nearby?: true;
  here: SceneThing[];
  /** The speaker's own items: id → name. */
  carries: Record<string, string>;
  /** Ids of the carried items the game itself uses up (consumables) — the only ones `use` may name. A key or
   * a torch is narrated by the DM instead (Castle Black: two-pass `use` deleted both). */
  usable: string[];
  /** The speaker's own spells, by name — the only ones `cast` may name. */
  spells?: string[];
  /** In a dungeon: `leave` (walking out of it) is offered. In a town (`town`) too — out of the town itself. */
  dungeon?: true;
  /** In a town: `explore` and travel `into` a building that isn't listed (rolled on the spot — establishments/place.ts) are offered. */
  town?: true;
  /** The dungeon's puzzle, when the speaker stands at it unsolved (dungeon/puzzle.ts): `answer`, `hint`, `reveal` are offered. */
  puzzle?: { sees: string; options: string[] };
  /** The group's place trades (a shop, shops/state.ts): `shop` — opening its wares — is offered, talking or not. */
  shop?: true;
  /** Every player character's name, wherever they are — `talk` never opens a conversation with one of them. */
  partyNames?: string[];
  /** When the world events set for the next day come, "HH:MM" — what a wait to a half-said hour means (selfWaitUntil). */
  pending?: string[];
}

export type ActionCommand = Record<string, string> & { cmd: string };

const SKILLS = ['Acrobatics', 'Animal Handling', 'Arcana', 'Athletics', 'Deception', 'History', 'Insight', 'Intimidation', 'Investigation',
  'Medicine', 'Nature', 'Perception', 'Performance', 'Persuasion', 'Religion', 'Sleight of Hand', 'Stealth', 'Survival'];

/** Commands a turn: one per thing the player does, in order. Measured 2026-10-18 (experiments/multi-command): one a turn
 * lost an action on every two-action line and sometimes kept the second ("grab the coins and head out" left the coins);
 * five caught 55/60 with no padding on real turns (jev.ts). runActions stops at the first roll. */
export const MAX_COMMANDS = 5;

export const CLASSIFY_RULES = `You read one player message in a tabletop game and decide whether the game itself carries it out.

"act" — the player, in this message, does one of these physical things right now:
  roll    a skill roll: search or investigate (Investigation), look or listen (Perception), read a person (Insight), recall lore (Arcana / History / Religion / Nature), or a physical feat (Athletics / Acrobatics / Stealth / Sleight of Hand)
  open    open a container or door
  take    pick up, pocket or stash what is in an open container
  grab    pick up a loose thing the scene or chat mentions that no listed container holds (a jar off a shelf, a bone, a candle) — anything small enough to carry, worthless or not
  break   smash, shatter, burn or otherwise destroy a small thing here or one they carry (a pendant, a jar, a candle, an idol) — never a door, gate, wall or barred way (forcing those is an Athletics roll)
  give    hand one of their own items to someone here
  use     drink, eat or apply one of their own usable items (marked "usable" below), on themselves or on a party member here (pouring it down their throat, rubbing it into their wound) — using anything else (a key in a lock, a torch on something) is "other"
  cast    cast one of their own spells (listed below) right now, on themselves or a party member here — reading a scroll they carry is "use", asking what a spell does is "ask"
  travel  go through a way out or to a named place
  leave   in a dungeon: walk out of it for good, back out the way they came — not a retreat to another room
  accept  agree to do a job someone here just offered
  help    assist another party member in what they are doing or about to do — the 2024 Help action: their next check has Advantage. Backing them up, standing over them as they threaten, playing along with their song, guarding them while they work all count — keeping watch on a place is a Perception roll, not help
  recruit ask the one they are talking with (or the one said below to be here on the party's side) to come along and join the party. Only with such a person — see "While talking" below
  dismiss tell someone travelling with the party (listed below) to stay behind — wait here, hide, stay put, go home, go no further: they part from the party where they are
  wait    let time pass where they are, doing nothing else of note — waiting, keeping watch or lying in wait for a while: "until" is the time they name in 24-hour "HH:MM" ("until midnight" is "00:00", "till dawn" is "06:00"), or a length like "2h", or "event" when they wait for something to happen or come
  take    (also) pull a posted notice down — take it from the notices on offer
  read    read or look over a board or a written thing — answer "other" with this one command, so the game master reads it out
"ask" — a question to the game master about what is here, what happened or what they find ("do I find anything?", "does it have anything on it?", "please check whether I've done it"): no commands. Questions never trigger a roll.
"other" — everything else, which the game master handles: talking to characters in the story, complaining, checking, reading or looking at a notice board (the read command above — never a roll), haggling over a price, asking for a quest to be marked done, or anything you are not sure about.

Skills (2024 PHB): Athletics (climb, jump, swim, lift, shove, force); Acrobatics (balance, tumble, keep footing); Sleight of Hand (pick a lock, palm, deft fingerwork); Stealth (sneak, hide); Arcana (magic, runes, spells, arcane lore); History (past events, old records, lineages); Investigation (search, deduce from clues, go through things); Nature (plants, animals' lore, weather, terrain); Religion (gods, rites, holy symbols); Animal Handling (calm, control or read an animal); Insight (read a person's intent, spot a lie); Medicine (treat wounds, stabilise, diagnose); Perception (notice, keep watch, listen); Survival (track, forage, find the way); Deception (lie, bluff); Intimidation (threaten); Performance (music, acting, storytelling to entertain); Persuasion (convince honestly, talk round).

Rules:
- Only what the message itself does. Never add a step they didn't state.
- Only what the speaker does. What they tell or ask someone else to do — go home, wait here, open the gate, run — is that one's to do, never a command for the speaker: no travel, open or take for it.
- A message that speaks and also acts (thanks someone, then walks off) is "act" with the command for the act.
- A question to the game master is "ask", even if it mentions an action or a skill — except a request to roll: "I want to make an X check", "make me roll X", "can I roll X on him?" is "act", roll X.
- Setting off somewhere with a question tacked on ("heading to X — you know it?") is "act", travel: the going is the act, the question is talk.
- Waiting or keeping watch over time — until a time, for a while, or until something comes — is wait, never a roll. A single look around is a Perception roll.
- When in doubt: "other". A wrong "act" is worse than handing the line to the game master.
- A roll only when something could be missed or could go wrong. Watching for a threat or something hidden (a tail, a thief, an ambush, a trap) is a Perception roll. But looking about for someone to talk to or ask, or going to get a thing someone just said is there, is "other" — nothing is hidden.
- A question or request put to someone in the story is talk ("other"), even with "search", "look" or "investigate" in it.
- Explaining a roll already made (the game master just asked what it was for) is "other" — never a new roll.
- One command for each physical thing the message does, in the order said — at most ${MAX_COMMANDS}. Never a step they didn't state. Shouting, asking or talking alongside them is not a command.
- Only the player's own items, and only the ones the message names.

Examples (other wording than you'll see):
- "I look over the bounty board" → other, read the board (the game master reads the notices out)
- "what does the plaque say?" → ask
- "anything else in here?" → ask
- "I search under the bed" → act, roll Investigation
- "I look around for someone who might know the way" → other
- "I keep an eye out for an ambush" → act, roll Perception
- "I'll ask around. Who else was there that night?" → other
- (the game master asked what a roll was for) "I was trying to read him" → other
- "I kick out the rotten beam holding the grate" (a barred way here) → act, roll Athletics at that barred way
- "I help Shifter lift the gate" / "I'll give Cress a hand with that" / "I help her" (a party member) → act, help them
- "Cress should help me" / "can you help me with this?" / "can someone help?" → other (asking for help isn't helping; only the helper's own line is help)
- "I heave the bars up" / "I lever it with the plank" / "I try again" (just tried a barred way) → act, roll Athletics at that barred way
- "I'd like a perception check on that window" → act, roll Perception
- "I'm off to the old mill — anyone know the way?" (the mill is a place or way out here) → act, travel there
- "I grab the coins out of the chest" (open chest) → act, take from the chest
- "I'll take the bottle anyway" (a bottle the game master just described, in no listed container) → act, grab "bottle"
- "I pick up the altar" → other (too big to carry)
- "I bring my hammer down on the amulet" / "I crush the vial under my boot" → act, break "amulet" / "vial"
- "Fine, I'll track the wolf down for you" (a job just offered) → act, accept that job
- "I rip the wanted poster off the wall and yell for the sheriff" → act, accept that notice — the yelling is talk
- "I'll do it for ten gold instead" → other (the NPC decides the price)
- "I cast Mage Armor on myself" / "casting Bless on Cress" (their own spells) → act, cast it on self / on her
- "I tip my healing draught down her throat" (a party member) → act, use it on her; "I hand her my draught" → act, give it to her
- "Wait here for me, I'll be back" / "Stay by the gate" / "I leave her here" (to one travelling with the party) → act, dismiss them
- "We're done here, let's get out of this place" / "I head back to the surface" (in a dungeon) → act, leave
- "Fall back to the hall!" (in a dungeon) → other — another room, not leaving

Answer with one JSON object and nothing else — no prose, no markdown:
{"intent": "act" | "ask" | "other", "commands": [ one command per thing done, at most ${MAX_COMMANDS} ]}
Commands, with ids in [brackets] from the scene below ("area" for a roll at nothing in particular):
{"cmd": "roll", "skill": "Investigation", "target": "area"} — forcing, lifting, prying, levering or breaking a barred way or what blocks it is an Athletics roll at the barred way's id (Sleight of Hand for deft work); looking it over is Investigation
{"cmd": "open", "target": "<id>"}
{"cmd": "take", "from": "<container or notice id>"}
{"cmd": "grab", "thing": "<what, in a few words, as the chat describes it>"}
{"cmd": "break", "thing": "<what, in a few words, as the chat describes it>"}
{"cmd": "read", "target": "<board or object id>"}
{"cmd": "give", "item": "<their item id>", "to": "<person id>"}
{"cmd": "use", "item": "<their item id>", "on": "self" | "<party member's person id>"}
{"cmd": "cast", "spell": "<one of their spells>", "on": "self" | "<party member's person id>"}
{"cmd": "travel", "to": "<way out or place id>"}
{"cmd": "accept", "offer": "<offer id>"}
{"cmd": "help", "to": "<party member's person id>"}
{"cmd": "recruit", "approach": "Persuasion|Intimidation|Deception"} — only while talking with someone
{"cmd": "dismiss", "ally": "<id of one travelling with the party>"}
{"cmd": "leave"} — only in a dungeon
"ask" always has "commands": []; "other" has [] or the one read command.`;

/** Added only while talking with someone (`talkingWith`), dungeon or open world alike: the recruit rules and examples
 * ride on conversation turns only. Tuned on experiments/recruit-intent (SET=tune), judged on all. */
export const TALK_RULES = `While talking with someone (said below):
- Asking or ordering them to come along is "act", recruit — though it is talk, and though it comes inside a vow, a promise, an explanation or a line that also does something (takes their hand, grips them, raises a weapon, pays them). Any wording counts: come with me, follow me, stay close, you're with us, join us, walk ahead of us, get up and move.
- Taking them hostage or prisoner — seizing them, binding them, a blade at their throat, marching them along — is recruit by Intimidation: they come with the party as its captive.
- The approach is how they ask. Honest asking, promising, offering pay or a share: Persuasion. A threat or force, spoken or shown (a weapon aimed at them, a grip on them, "or else", a punishment if they refuse): Intimidation — a weapon or a threat with an order to move makes it Intimidation however short. Anything the player says or shows that is false — a lie, a pretended identity, a false claim, an aside that they're lying: Deception, however friendly the words.
- Coin or a gift handed over as part of the ask is the recruit alone — no take, grab or give beside it.
- Telling them to stay, wait, hide or go somewhere without the party is not recruit, and not the speaker's travel: dismiss when they travel with the party (listed below), otherwise other. Handing them something as you do is give, to them.
Examples (other wording than you'll see):
- "Come with us — it isn't safe for you here" → act, recruit by Persuasion
- "You're coming with us, or we leave you for the rats" → act, recruit by Intimidation
- I put my sword to his throat: "Walk." → act, recruit by Intimidation
- I twist the scout's arm behind her back: "You're our prisoner now." → act, recruit by Intimidation
- "The duke himself sent for you — ride with us" (the duke sent nobody) → act, recruit by Deception
- I press five silver into her palm: "Guide us to the pass." → act, recruit by Persuasion
- "I'll be back for you — hide in here until then" (not travelling with the party) → other; to one travelling with it → act, dismiss them
- "Hold my lantern and wait by the stair" → act, give the lantern to them
- "Go back to your family, we'll manage" (not travelling with the party) → other — they go, the speaker stays
- "Head to the smithy and wait for us there" → other — never the speaker's travel
- "You'll haul our packs. Up, or the chains go back on." → act, recruit by Intimidation
- "Can a few of you walk down to the forge and see this for yourselves?" → other — coming along to see or help with one thing is not joining the party
- Asking someone else nearby, not the one being talked with, is never recruit: other`;

/** Added only in a town, outside a conversation (`town`, the same turns the schema offers explore and travel `into`):
 * every other scene's prompt stays exactly as it was. The town's ordinary buildings are rolled by the game
 * (establishments/place.ts). One verb for going anywhere: a separate "enter" split the model between two (town-explore). */
export const TOWN_RULES = `In a town (as here), also:
  explore      look around at the buildings, shops and doors nearby, or wander the street to see what's there — not a search for something hidden (that is a Perception or Investigation roll)
  travel into  go into a building of the town that is not listed below ("that house", "the corner shop", "a bakery", "the nearest tavern") — the game finds or builds it. Setting off to look for a kind of place (a tailor, a temple, somewhere to eat) is travel into that kind — not explore
  leave        here too: walk out of the town itself — through its gates, onto a road, out into the country or to somewhere beyond it. Never stepping out of a building into the street: that is travel to a listed place, or "other"
{"cmd": "explore"}
{"cmd": "travel", "into": "<the building, in a few words as said>"}
{"cmd": "leave"}
Examples (other wording than you'll see):
- "I wander the square looking at the shops" / "let's walk the street and see what's there" → act, explore
- "I step into the little house on the corner" / "is there a bakery? I go in" (not a listed place) → act, travel into "little house on the corner" / "bakery"
- "I go looking for a tailor" (not a listed place) → act, travel into "tailor" — asking where one is is directions
- "we're off to the old quarry north of town" / "out the gate and onto the coast road" → act, leave — never travel to a listed place they didn't name
- "I leave the inn" / "I step outside" (from a building) → not leave: travel to the listed place they go to, or other`;

/** Added in a town, talking or not (`town`): the game works the way out from the town map (townDirections.ts), so a
 * guard's "third house on the left" is the house that's there. Mid-talk too — that's who gets asked. */
export const DIRECTIONS_RULES = `In a town, also:
  directions  ask the way to a place, a person's home or a street in this town — of whoever they're talking with, a passer-by or anyone around ("where can I find…", "which way to…", "how do I get to…", "where does … live?")
- Asking where something or someone in town is, is "act", directions — never "ask", and never travel: they haven't set off.
- Going there is travel, not directions.
{"cmd": "directions", "to": "<the place, person or street, as said>"}
Examples (other wording than you'll see):
- "Excuse me, which way to the cooper's?" → act, directions to "the cooper's"
- "Do you know where old Hale lives?" → act, directions to "old Hale"
- "Where's Lantern Row from here?" → act, directions to "Lantern Row"`;

/** Added only in a place that trades (`shop`), talking or not — a nameless shopkeeper is rarely a conversation: the game
 * shows its wares and prices (shops/), so a wish to buy, sell or barter opens them instead of the DM making up stock. */
export const SHOP_RULES = `This place is a shop. Here, also:
  shop  anything about its goods: asking what they sell, whether they have a thing, or what something costs; looking over or browsing their goods; offering to buy, sell, trade or barter
  commission  asking them to make something to order — forge, brew, sew or craft it, to collect later
- A question about their goods or prices is "act", shop — never "ask": the game answers it by showing the wares.
- Looking over their goods is shop, never a Perception or Investigation roll.
- Handing something to them, giving it back or telling them to keep it, with no price asked, is give (or other) — never shop. Shop is only for buying, selling, prices or looking over their goods.
{"cmd": "shop"}
{"cmd": "commission"}
Examples (other wording than you'll see):
- "Got any rope?" / "What's the price on the lantern?" → act, shop
- "Could you put together a pair of boots for me?" → act, commission
- "Let me have a browse" → act, shop
- "What would you give me for this old cloak?" → act, shop
- "Any news from the road?" → other — talk, not trade`;

/** Mid-talk outside a shop (Max, 2026-11-26): the one talked with may sell from their own pack — the game decides whether
 * they do the first time anyone asks (shops/npcTrade.ts), so only `shop`; nothing is made to order away from a shop. */
export const TALK_SHOP_RULES = `You're talking with someone and this place is no shop, but they may have things of their own to sell. Also:
  shop  asking what they have for sale, whether they'd sell a thing, or what something of theirs costs; looking over their wares; offering to buy from them, sell to them or barter
- A question about their wares or prices is "act", shop — never "ask": the game finds out whether they sell anything.
- Only buying, selling, prices or wares are shop. Ordering food or drink, paying for a room or a service, asking for news, directions or help is not shop.
- Handing something to them with no price asked is give (or other) — never shop.
{"cmd": "shop"}
Examples (other wording than you'll see):
- "Anything in there you'd part with?" / "What would you want for the lamp?" → act, shop
- "Let's see what you're carrying for sale" → act, shop
- "Pour me whatever's hot" → other
- "What do you charge to stable a horse?" → other — a service they give, not goods they sell
- "Who runs things around here?" → other — talk, not trade`;

/** Added outside a dungeon (a dungeon's floor plan names who's there, and its narrator opens talks by those names):
 * `talk` opens a conversation with someone not in the party, named or not, so they're someone from then on — a memory
 * and the talk prompt (conversationEvent.ts). Never between party members. */
export const START_TALK_RULES = `Speaking to someone here who is not in the party — greeting them, asking them something, calling them over, answering them — also:
  talk  start talking with them: anyone of the place, named or not (a barkeep, a guard, "the woman at the stall")
- A question put to such a person is "act", talk — not "ask", which is for the game master.
- Never a party member (the party is listed below): talk between party members is "other".
- Already talking with that same one (said below): not talk.
{"cmd": "talk", "to": "<who, as the player names them or the chat describes them>"}
Examples (other wording than you'll see):
- I wave the stable hand over. "Got a moment?" → act, talk to "the stable hand"
- "Morning! Is the ferry running today?" (to the ferryman the chat just described) → act, talk to "the ferryman"
- "Keep your eyes open" (to a party member) → other`;

/** Added only while the speaker stands at the dungeon's unsolved puzzle (`puzzle`). The game checks the answer
 * (dungeon/puzzle.ts); the classifier only hears that one was given, and what. */
export const PUZZLE_RULES = `A puzzle is here (said below). Also:
  answer  give the puzzle an answer, right now — choose, pull, press, set, say, place, drink or use one of its options, put them in an order, pair them, or speak or set a code. Thinking aloud, guessing what it might be or asking about it is not an answer
  hint    ask the game master for a hint, a clue or a nudge about the puzzle
  reveal  ask to be told the puzzle's answer outright, or to skip it
{"cmd": "answer", "answer": "<the option as they name it; several in their order, comma-separated; pairs as a=b, comma-separated; or the code>"}
{"cmd": "hint"}
{"cmd": "reveal"}
Examples (other wording than you'll see):
- "I press the third tile" → act, answer "third tile" as the options name it
- "Moon, then sun, then star" (setting them in order) → act, answer "moon, sun, star"
- "Could it be the one on the left?" → other (a guess aloud, not an answer)
- "We're stuck — any clue?" → act, hint
- "Can we just have the answer?" → act, reveal`;

/** The classifier's whole system prompt for a scene. */
export const classifierPrompt = (scene: ClassifierScene) =>
  [CLASSIFY_RULES, scene.town && !talking(scene) ? TOWN_RULES : '', scene.town ? DIRECTIONS_RULES : '', scene.talkingWith ? TALK_RULES : '', scene.shop ? SHOP_RULES : talksTrade(scene) ? TALK_SHOP_RULES : '', scene.dungeon ? '' : START_TALK_RULES, scene.puzzle ? PUZZLE_RULES : '', sceneText(scene)].filter(Boolean).join('\n\n');

const listing = (t: SceneThing) => `${t.name} [${t.id}]${t.kind === 'container' && t.contents ? `, holding ${t.contents.join('; ') || 'nothing'}` : ''}`;

export function sceneText(scene: ClassifierScene): string {
  const list = (...kinds: SceneThing['kind'][]) => scene.here.filter(t => kinds.includes(t.kind)).map(t => `- ${listing(t)}`).join('\n') || '- nothing';
  const has = (kind: SceneThing['kind']) => scene.here.some(t => t.kind === kind);
  return [
    `Place: ${scene.place}`,
    scene.talkingWith ? scene.nearby ? `${scene.talkingWith} is here, on the party's side.` : `${scene.speaker} is talking with ${scene.talkingWith}.` : '',
    `Found here:\n${list('container', 'object', 'board')}`,
    has('offer') ? `Jobs and notices on offer:\n${list('offer')}` : '',
    `Ways out and nearby places:\n${list('exit', 'place')}`,
    has('obstacle') ? `Barred ways here (locked or blocked):\n${list('obstacle')}` : '',
    scene.puzzle ? `The puzzle here: ${scene.puzzle.sees}${scene.puzzle.options.length ? `\nIts options: ${scene.puzzle.options.join('; ')}` : ''}` : '',
    `People here:\n${list('person')}`,
    has('ally') ? `Travelling with the party:\n${list('ally')}` : '',
    !scene.dungeon && scene.partyNames?.length ? `The party (player characters): ${scene.partyNames.join(', ')}` : '',
    has('quest') ? `The party's quests:\n${list('quest')}` : '',
    scene.spells?.length ? `${scene.speaker}'s spells: ${scene.spells.join(', ')}` : '',
    `${scene.speaker} carries: ${Object.entries(scene.carries).map(([id, n]) => `${n} [${id}]${scene.usable.includes(id) ? ' (usable)' : ''}`).join(', ') || 'nothing'}`,
  ].filter(Boolean).join('\n\n');
}

/** Whether `to` is a player character (any, here or not) or a party member listed here — never a conversation. */
const talksToParty = (scene: ClassifierScene, to: string) =>
  [...(scene.partyNames ?? []), ...scene.here.filter(t => t.kind === 'person' && t.party).map(t => t.name)].some(n => namesPlace(to, n));

/** In a conversation — not just someone on the party's side in sight (`nearby`). */
const talking = (scene: ClassifierScene) => !!scene.talkingWith && !scene.nearby;
/** Mid-talk outside a shop and a dungeon: `shop` is offered for the one talked with's own wares (TALK_SHOP_RULES). */
const talksTrade = (scene: ClassifierScene) => talking(scene) && !scene.shop && !scene.dungeon;

/** The forced answer: intent first, then up to MAX_COMMANDS commands whose ids exist in the scene. Every intention the model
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
      // anyOf, not oneOf: OpenAI's strict mode refuses oneOf (every gpt-6-luna classifier call, 2026-10-19).
      commands: { type: 'array', maxItems: MAX_COMMANDS, items: { anyOf: [
        // A roll is aimed at the area, a thing, a way out or a person — never a board, notice or quest.
        ...variant('roll', { skill: SKILLS, target: ['area', ...ids('container', 'object', 'exit', 'person', 'obstacle')] }),
        ...variant('open', { target: ids('container', 'exit') }),
        ...variant('take', { from: ids('container', 'offer') }),
        { type: 'object', properties: { cmd: { const: 'grab' }, thing: { type: 'string' } }, required: ['cmd', 'thing'], additionalProperties: false },
        { type: 'object', properties: { cmd: { const: 'break' }, thing: { type: 'string' } }, required: ['cmd', 'thing'], additionalProperties: false },
        ...variant('read', { target: ids('board', 'object') }),
        ...variant('give', { item: items, to: ids('person') }),
        ...variant('use', { item: scene.usable, on: ['self', ...scene.here.filter(t => t.kind === 'person' && t.party).map(t => t.id)] }),
        ...variant('cast', { spell: scene.spells ?? [], on: ['self', ...scene.here.filter(t => t.kind === 'person' && t.party).map(t => t.id)] }),
        // Travel is exploring's (Max, 2026-10-18): mid-talk "run to the Rusty Flagon and tell them we're coming" to Tam
        // moved the party 5/5 whatever the rules said. Leaving a talk goes to the DM, who has TRAVEL.
        ...(talking(scene) ? [] : variant('travel', { to: ids('exit', 'place') })),
        ...variant('accept', { offer: ids('offer') }),
        // No skill: 20b named the right one about half the time — the helped one's own roll says which (help.ts).
        ...variant('help', { to: scene.here.filter(t => t.kind === 'person' && t.party).map(t => t.id) }),
        ...(scene.talkingWith ? variant('recruit', { approach: [...APPROACHES] }) : []),
        ...variant('dismiss', { ally: ids('ally') }),
        // Out in the world, not mid-talk: in a dungeon the Director keeps time, and a wait mid-talk is the one talked with's.
        ...(scene.dungeon || talking(scene) ? [] : [{ type: 'object', properties: { cmd: { const: 'wait' }, until: { type: 'string' } }, required: ['cmd', 'until'], additionalProperties: false }]),
        ...(scene.dungeon ? [] : [{ type: 'object', properties: { cmd: { const: 'talk' }, to: { type: 'string' } }, required: ['cmd', 'to'], additionalProperties: false }]),
        ...(scene.shop ? ['shop', 'commission'] : talksTrade(scene) ? ['shop'] : []).map(cmd => ({ type: 'object', properties: { cmd: { const: cmd } }, required: ['cmd'], additionalProperties: false })),
        ...(scene.dungeon || (scene.town && !talking(scene)) ? [{ type: 'object', properties: { cmd: { const: 'leave' } }, required: ['cmd'], additionalProperties: false }] : []),
        ...(scene.town && !talking(scene) ? [
          { type: 'object', properties: { cmd: { const: 'explore' } }, required: ['cmd'], additionalProperties: false },
          { type: 'object', properties: { cmd: { const: 'travel' }, into: { type: 'string' } }, required: ['cmd', 'into'], additionalProperties: false },
        ] : []),
        ...(scene.town ? [{ type: 'object', properties: { cmd: { const: 'directions' }, to: { type: 'string' } }, required: ['cmd', 'to'], additionalProperties: false }] : []),
        ...(scene.puzzle ? [
          { type: 'object', properties: { cmd: { const: 'answer' }, answer: { type: 'string' } }, required: ['cmd', 'answer'], additionalProperties: false },
          { type: 'object', properties: { cmd: { const: 'hint' } }, required: ['cmd'], additionalProperties: false },
          { type: 'object', properties: { cmd: { const: 'reveal' } }, required: ['cmd'], additionalProperties: false },
        ] : []),
      ] } },
    },
    required: ['intent', 'commands'], additionalProperties: false,
  };
}

/** The classifier's verdict. "act" runs `commands`; otherwise the DM handles the line, told `note` when the
 * classifier saw what it is (reading a board) without it being the game's to carry out. */
export interface ActionVerdict { act: boolean; commands: ActionCommand[]; note?: string; question?: true }

const NOT_A_NAME = new Set(['the', 'and', 'off', 'old', 'new', 'for', 'with']);
const nameWords = (text: string) => text.toLowerCase().replace(/['’]s\b/g, '').split(/[^a-z]+/)
  .filter(w => w.length > 2 && !NOT_A_NAME.has(w)).map(w => w.replace(/s$/, ''));

/** Whether the player's words name a listed place: a word of its name ("the Flagon" for the Rusty Flagon), or its kind
 * ("the temple" for the Temple of the Dawn). A rolled stand-in's "off Market Square" doesn't count — every door on the
 * square has it. gpt-oss-20b moved the party to a place nobody named in 48 of 1,200 town runs (the Rusty Flagon from "the
 * east road", the Waystation from "the peat banks"); experiments/town-explore.
 * ponytail: names and kinds only — "the inn" for a listed inn called the Sooted Swan goes to the DM; reading each
 * place's Kind would catch it. */
export function namesPlace(said: string, place: string): boolean {
  const heard = new Set(nameWords(said));
  const kind = typeOf(place)?.type;
  return nameWords(place.replace(/\s+off\s+.*$/i, '')).some(w => heard.has(w)) || (!!kind && typeOf(said)?.type === kind);
}

/** A building the player's words point at, for travel `into`: their own words (not a listed place's name — "the
 * nearest shop" came back as into "the Rusty Flagon" 17/30), and a kind of building or a plain "building"/"door" — not
 * "the peat banks west of the causeway", which would roll a random building to walk into (Morhollow, 6/30). A listed
 * place they named passes too: "I head to the Rusty Flagon" often comes back as into "Rusty Flagon" (fromClassifier). */
const BUILDING = /\b(building|door|doorway|establishment|premises|storefront|shopfront)\b/i;
/** Someone's own ("the widow's place", "Hale's") — whose it is, the game resolves (townDirections travelTarget). */
const SOMEONES = /\w['’]s\b/;
export const pointsAtBuilding = (said: string, into: string) => namesPlace(said, into) && (!!typeOf(into) || BUILDING.test(into) || SOMEONES.test(into));

/** `leave` in a town is out of the town itself; "I leave the tavern" / "I step outside" left town 9 in 60 runs
 * (town-explore). Words about a building or going outside, with nothing about the town or a way out of it, are the DM's.
 * ponytail: word lists — a way out they phrase some other way ("I'm off to see my mum in the next valley") still passes. */
const OUT_OF_TOWN = /\b(town|city|village|hamlet|gates?|walls?|road|roads|country|countryside|wilds?|hills?|forest|woods|outskirts|coast|moor|bog|fields?)\b/i;
export const leavesTown = (said: string) => OUT_OF_TOWN.test(said) || !(typeOf(said) || /\b(outside|indoors|inside|the street)\b/i.test(said));

/** A wait's "until" as world seconds from `now`: "HH:MM" is the next such time, "2h" that long (a day at most), "event"
 * — waiting for something to come — `WAIT_FOR_EVENT_SECS` at most (actions.ts stops it sooner when an event fires).
 * Null for anything else. */
export const WAIT_FOR_EVENT_SECS = 8 * 3600;
export function waitTarget(until: string, now: number): number | null {
  const v = until.trim().toLowerCase();
  if (v === 'event') return now + WAIT_FOR_EVENT_SECS;
  const len = v.match(/^(\d+(?:\.\d+)?)\s*h(?:ours?)?$/);
  if (len) { const h = Number(len[1]); return h > 0 && h <= 24 ? now + Math.round(h * 3600) : null; }
  const at = v.match(/^(\d{1,2}):(\d{2})$/);
  if (!at || Number(at[1]) > 23 || Number(at[2]) > 59) return null;
  const day = Math.floor(now / 86400) * 86400, t = day + Number(at[1]) * 3600 + Number(at[2]) * 60;
  return t > now ? t : t + 86400;
}

/** The answer back to game commands: a roll is a check, a notice taken off a board is accepted, a read of the
 * missive board is the game's (its overlay), any other read goes to the DM. Ids that aren't in the scene (a provider that couldn't force
 * the schema) make it "other", and so does travel to a listed place the player's words (`said`) don't name. */
/** The one chat line a board read posts (actions.ts) — what tells a notice taken just after reading from one nobody read. */
export const boardReadLine = (n: number) => `You see a wooden board with ${n ? n : 'no'} missive${n === 1 ? '' : 's'} pinned to it.`;
const BOARD_READ = /You see a wooden board with (?:\d+|no) missives? pinned to it\./;
/** Words about a board and what's posted on it. */
/** The job itself in the words ("your notice", "the work you posted"). */
const JOB_WORDS = /\b(?:notices?|missives?|postings?|posted|board|jobs?|work|task|bounty|request|offer)\b/i;
const BOARD_WORDS = /\b(?:board|notices?|missives?|postings?|posted|pinned|flyers?|leaflets?|bills?|listings?)\b/i;
/** Words about what's posted — a look at those is reading the board, never a roll ("examine it for recent postings"). */
const POSTINGS = /\b(?:notices?|missives?|postings?|posted|pinned|flyers?|leaflets?|bills|listings?|what'?s (?:on|up on) (?:it|the board))\b/i;
/** Reading, in a player's words: what a look over a board is. */
const READS = /\b(?:read(?:s|ing)?|scan(?:s|ning)?|search(?:es|ing)?|skim(?:s|ming)?|look(?:s|ing)? (?:over|at|through)|peer(?:s|ing)? at|study|studies|go(?:es)? over|check(?:s)? (?:the|what))\b/i;
/** Someone here a line speaks to by name — "Mara, the roof's done", "I tell Mara …", a shout of "Mara!" — or undefined.
 * Their first name is enough; naming someone in passing ("I ask the guard about Mara") isn't speaking to them. */
export function addressed(scene: ClassifierScene, said: string): string | undefined {
  for (const t of scene.here) {
    if (t.kind !== 'person' || t.party) continue;
    const first = t.name.split(/\s+/)[0]!.replace(/[^\w'’-]/g, '');
    if (first.length < 3 || !/^[A-Z]/.test(first)) continue;
    const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const n = `(?:${esc(first)}|${esc(t.name)})`;
    const speaks = new RegExp(`(?:^|["“]\\s*)${n}\\b\\s*[,!?]|,\\s*${n}\\s*[.!?,]|\\b${n}\\s*[,!?]["”]?(?:\\s|$)|\\b(?:say|says|ask|asks|tell|tells|call|calls|shout|shouts)\\s+(?:to\\s+)?${n}\\b(?!\\s+about)`, 'i');
    if (speaks.test(said)) return t.name;
    // Going to someone standing right here by name is meeting them, not a search (autoplay 2026-11-25: "looking for
    // Mara Doss" with her at the table rolled Perception to spot her, and a guard denied she was there).
    const seeks = new RegExp(`\\b(?:look(?:s|ing)? (?:around )?for|search(?:es|ing)? for|seek(?:s|ing)? out|find|finds|approach(?:es|ing)?|(?:walk|walks|walking|go|goes|head|heads|step|steps|make (?:my|our) way) (?:over |up |across )?to(?:wards?)?)\\s+${n}\\b(?!['’]s)`, 'i');
    if (seeks.test(said)) return t.name;
  }
  return undefined;
}

/** Striking a deal, in a player's words: agreeing to do the job, not just "I'll" anything. */
// "it/that/this" is the job only when no other thing follows ("I'll take this cellar myself" is no deal —
// experiments/classifier-probe), and "the …" only when it is the job or its pay.
const COMMITS = /\b(?:deal|it['’]?s a deal|you have a deal|agreed|i accept|count me in|i['’]?m in|i['’]?ll (?:take|do|handle|accept) (?:(?:it|that|this)(?:\s+on)?(?!\s+(?!(?:for|if|then|now|tonight|today|gladly|happily|and|but|so)\b)[a-z])|(?:the|your) (?:job|work|task|offer|deal|contract|coin|money|pay)|you up on|on)|i['’]?ll take \d+|i['’]?ll take \w+ (?:gold|silver|coins?)|i['’]?ll help (?:you|with)|\w+ (?:gold|silver|copper|coins?|pieces?|marks?) it is)\b/i;

/** Asking someone to come along with the party ("come with me", "follow us", "join us") — not telling them not to. */
const COMES_ALONG = /(?<!\b(?:don['’]t|do not|not|never|won['’]t)\s+)\b(?:come (?:with|along with|down with|up with) (?:me|us)|come along\b|follow (?:me|us)\b|join (?:me|us|the party)\b|you['’]re (?:coming with|with) (?:me|us)\b|(?:ride|walk|travel|go) with (?:me|us)\b|accompany (?:me|us)\b)/i;
/** Any words of asking someone along — looser than COMES_ALONG, the floor a classifier's own recruit must meet. */
const ASKS_ALONG = /\b(?:with (?:me|us)|together|join|along|accompany|follow (?:me|us)|come|coming|help (?:me|us)|at my side|by my side|side by side|need you)\b/i;
/** The speaker waiting on their own ("I'll wait", "we keep watch"). */
export const SELF_WAIT = /\b(?:i|we)(?:['’]ll| will| shall)?\s+(?:(?:just|simply)\s+)?(?:wait|await|keep watch|stand watch|bide|be waiting)\b|\b(?:i|we)\s+(?:settle|sit|hunker|stay)(?:\s+(?:in|down|back|here))*\s+to\s+(?:wait|await)\b/i;
/** Staying put till something ("I'll remain near the door until sunset", "I settle into the chair … until our meeting",
 * "keep a watchful eye on the entrance until sunset") — a wait, though no "wait" is said (autoplay 2026-11-25).
 * Never someone else told to ("I ask her to stay until dawn"). */
const STAYS_UNTIL = /\b(?:i|we)\b(?:['’]ll| will| shall)?[^.!?]{0,60}?(?<!\bto\s)\b(?:remain|stay|linger|settle|keep (?:a |my )?(?:watch|watchful eye|eye|an eye))\b[^.!?]*\b(?:until|till)\b/i;
const waitsSelf = (s: string) => SELF_WAIT.test(s) || STAYS_UNTIL.test(s);
const CLOCK_SAID =/\b(?:at|until|till|after|around|by)\s+(?:(noon|midnight)|(\d{1,2})(?::(\d{2}))?\s*(?:([ap])\.?m\.?\b)?)/i;
const HOUR_WORDS = ['twelve', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven'];
/** Hours a sentence says with no am/pm, as hour-of-twelve and minutes: "at 8", "until 8:30", "around eight thirty",
 * "half past eight", "quarter to nine" (any dash between the words). */
function halfSaidTimes(s: string): Array<{ h: number; m: number }> {
  const W = '(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)', D = '[\\s\\-\\u2010-\\u2015]+';
  const hour = (w: string) => /^\d+$/.test(w) ? Number(w) : HOUR_WORDS.indexOf(w.toLowerCase());
  const out: Array<{ h: number; m: number }> = [];
  for (const m of s.matchAll(new RegExp(`\\b(half|quarter)${D}(past|to)${D}${W}\\b`, 'gi'))) {
    const back = m[2]!.toLowerCase() === 'to', min = m[1]!.toLowerCase() === 'half' ? 30 : 15;
    out.push({ h: (((hour(m[3]!) - (back ? 1 : 0)) % 12) + 12) % 12, m: back ? 60 - min : min });
  }
  for (const m of s.matchAll(new RegExp(`\\b(?:at|until|till|after|around|by)\\s+${W}(?::(\\d{2})|${D}(thirty|fifteen|forty${D}?five))?\\b(?!\\s*[ap]\\.?m)`, 'gi'))) {
    const h = hour(m[1]!);
    if (h < 0 || h > 12 || m[1] === '0') continue; // "twelve" is 0
    out.push({ h: h % 12, m: m[2] ? Number(m[2]) : !m[3] ? 0 : /^thirty/i.test(m[3]) ? 30 : /^fifteen/i.test(m[3]) ? 15 : 45 });
  }
  return out;
}
/** Waiting on something to come, not for a while ("when the shift ends", "until she comes", "for her"). */
const WAITS_ON = /\b(?:when|until|till|for (?:her|him|them|you|the|my|our))\b/i;
/** The clock time ("HH:MM") a line has the speaker waiting until, when it says one plainly: 24-hour, am/pm, noon or
 * midnight. "until ten" is left to the classifier — morning or night is the scene's to say. Waiting on something with
 * no time said ("I'll be waiting in the courtyard when the shift ends") is "event": till the next thing set to happen
 * (autoplay 2026-11-25: the meeting was set for seven, and the wait never came). An hour said without am/pm ("until
 * half-past eight") is the pending event's at that hour, when one is (`pending`, "HH:MM") — the meeting it means. */
export function selfWaitUntil(said: string, pending: string[] = []): string | undefined {
  for (const s of said.split(/(?<=[.!?])\s+/)) {
    if (!waitsSelf(s)) continue;
    const set = pending.find(t => halfSaidTimes(s).some(h => Number(t.slice(0, 2)) % 12 === h.h && Number(t.slice(3)) === h.m));
    if (set) return set;
    const m = s.match(CLOCK_SAID);
    if (!m) continue;
    if (m[1]) return m[1].toLowerCase() === 'noon' ? '12:00' : '00:00';
    let h = Number(m[2]);
    const min = m[3] ?? '00';
    if (m[4]) { if (h < 1 || h > 12) continue; h = (h % 12) + (m[4].toLowerCase() === 'p' ? 12 : 0); }
    else if (h > 0 && h < 13) continue;
    if (h > 23 || Number(min) > 59) continue;
    return `${String(h).padStart(2, '0')}:${min}`;
  }
  // A time half-said ("until ten") is no "something to come": the classifier's.
  return said.split(/(?<=[.!?])\s+/).some(s => waitsSelf(s) && WAITS_ON.test(s) && !CLOCK_SAID.test(s) && !/\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i.test(s)) ? 'event' : undefined;
}

/** Setting off for somewhere, in a sentence of the speaker's own narration ("I nod, thank him, and head for …"). */
// Seeking a place out is going there too ("I search around for the Armorer" came back as other, and the narrator walked
// her in while the token stayed in the street — briar-courts 2026-11-26).
const SETS_OFF = /\b(?:(?:head|heads|walk|walks|go|goes|set off|make (?:my|our) way|hurry|stride|begin walking|start walking|step out|steps out)\s+(?:straight\s+|back\s+|on\s+)?(?:for|to|toward|towards|into|onto|over to|up|down|across|along)|(?:search|searches|look|looks|hunt|hunts)(?:\s+around)?\s+for)\b/i;
const OWN_LINE = /^\s*(?:i|we)\b/i;
const PASSES = /\b(?:past|away from|behind|beyond|leav\w*)\b/i;
/** The listed place of the town a line has the speaker setting off for, named in full in the same sentence. */
function placeGoneTo(scene: ClassifierScene, said: string): string | undefined {
  const words = said.replace(/["“][^"”]{25,}["”]/g, ' '); // speech, not a sign's name
  for (const s of words.split(/(?<=[.!?])\s+/)) {
    if (!OWN_LINE.test(s) || !SETS_OFF.test(s) || PASSES.test(s)) continue;
    const at = s.slice(s.search(SETS_OFF)).toLowerCase();
    const hit = scene.here.filter(t => t.kind === 'place' && at.includes(t.name.toLowerCase().replace(/^the\s+/, '')));
    if (hit.length === 1) return hit[0]!.id;
  }
  return undefined;
}

/** Holding something out to someone: "take this", "here,", "a gift", "it's yours". */
const HANDS_OVER = /\b(?:take (?:this|it|my)\b|here(?:\s*[,—–-]| you go\b| it is\b)|gift|for you\b|it['’]s yours\b|keep it\b)/i;
/** Someone here a line asks after by full name ("is there anyone named Mara Doss?", "have you seen Tessa Brant?",
 * "where might Mara Doss be?") — the name as listed, or undefined. */
function askedAfter(scene: ClassifierScene, said: string): string | undefined {
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return scene.here.find(t => t.kind === 'person' && !t.party && t.name.includes(' ')
    && new RegExp(`\\b(?:named|called|by the name(?: of)?|seen|for|after|about|where(?:['’]s| is| might| can| could| would| do| does)?(?: (?:i|we) (?:find|meet))?)\\s+${esc(t.name)}\\b`, 'i').test(said))?.name;
}
/** A drink named only by its container ("I uncork a small vial and drink"), when the speaker carries one drinkable
 * thing — it (autoplay 2026-11-25: the narrator called it a new "Small Vial" picked up, and the potion stayed unspent). */
function onlyDraught(scene: ClassifierScene, said: string): string | undefined {
  if (!/\b(?:vial|flask|bottle|phial|draught|potion|tonic|elixir)\b/i.test(said)) return undefined;
  const drinks = scene.usable.filter(id => /\b(?:potion|elixir|draught|tonic|philter|philtre)\b/i.test(scene.carries[id] ?? ''));
  return drinks.length === 1 ? drinks[0] : undefined;
}
/** Drinking or eating something oneself. */
const CONSUMES = /\b(?:drink|drinks|drank|quaff|quaffs|gulp|gulps|swig|swigs|sip|sips|chug|chugs|uncork|uncorks|eat|eats|ate)\b/i;
/** The carried item a name means (its id). */
const carriedNamed = (scene: ClassifierScene, thing: string) => Object.entries(scene.carries).find(([, n]) => namesThing(thing, n.replace(/ ×\d+$/, '')))?.[0];
/** Who a thing is handed to: the one being talked to this turn, or already, or named in the words. */
function receiverOf(scene: ClassifierScene, commands: ActionCommand[], said: string): string | undefined {
  // The first that is someone here: a talk "to anyone" names nobody (autoplay 2026-11-25).
  for (const name of [commands.find(c => c.cmd === 'talk')?.to, scene.talkingWith, addressed(scene, said)]) {
    const id = name && scene.here.find(t => t.kind === 'person' && !t.party && (toSlug(t.name) === toSlug(name) || t.id === toSlug(name)))?.id;
    if (id) return id;
  }
  return undefined;
}
/** A threat in the asking: Intimidation. */
const THREATENS = /\b(?:or else|otherwise|or I['’]ll|I['’]ll make (?:sure|you)|or you['’]ll|or we['’]ll)\b/i;

/** What a line asks the way to, when it plainly asks and names someone or somewhere ("where can I find Beryl Finch?",
 * "point me to the Split Bell") — the name as said, else undefined. */
export function whereTo(said: string): string | undefined {
  const m = said.match(/\bwhere (?:(?:i|we) (?:can|could|might|would) find|can (?:i|we) find|might (?:i|we) find|would (?:i|we) find|do (?:i|we) find|is|are|does|do)\s+([^?.!,;"“”]+)|\b(?:point|direct) (?:me|us) (?:toward|towards|to)\s+([^?.!,;"“”]+)|\bthe way to\s+([^?.!,;"“”]+)/i);
  const named = said.match(/\bwhere\s+(?:(?:someone|a (?:man|woman|person)|the one) (?:named|called)\s+)?((?:[A-Z][\w'’-]*\s+){0,3}[A-Z][\w'’-]*)\s+(?:lives?|works?|is|stays?|can be found|keeps|hangs out|spends|might be|would be)\b/);
  const target = (m?.[1] ?? m?.[2] ?? m?.[3] ?? named?.[1])?.replace(/\s+(?:live|lives|work|works|stay|stays|be found|located)\b.*$/i, '').trim();
  return target && /\b[A-Z][a-z]{2,}/.test(target) && !/^(?:he|she|they|it|this|that|there|here)\b/i.test(target) ? target : undefined;
}

/** Taking a job on, in a player's words: "I'll do it", "I take this one", pulling or pocketing the notice. */
const TAKES_ON = /\b(?:i['’]?ll\b|i will\b|i can (?:do|handle|help)|i['’]?m (?:on it|in)|take (?:it|this|that|the|on)|(?:take|takes|took|pull|pulls|pulled|slide|slides|slid|lift|lifts|remove|removes|unpin|unpins|pry|pries|pluck|plucks)\b(?:[^.!?]{0,30}?)\b(?:notice|missive|posting|flyer|parchment|paper)\b|taking (?:it|this|that|the)|accept|pull(?:s|ed)? (?:it |the )?(?:down|off)|tear(?:s)? (?:it |the )?(?:down|off)|rip(?:s|ped)? (?:it |the )?(?:down|off)|pocket|tuck|stash)/i;

/** The notice a line names: its title ("the 'Heirloom Retrieval' notice") or its poster counts most, then the longer words
 * it shares with the notice's text. Only a clear winner — common words ("I'll need…") run through every notice. */
function noticeNamed(scene: ClassifierScene, said: string): string | undefined {
  const heard = new Set(nameWords(said));
  const scored = scene.here.filter(t => t.kind === 'offer' && t.id.startsWith('notice:')).map(t => {
    const text = t.name.replace(/^notice by [^:]+:\s*/, '').replace(/\([^)]*\)\s*$/, '');
    const title = nameWords(text.split(/\s+[—–-]\s+/)[0] ?? '');
    const poster = nameWords(t.id.slice('notice:'.length).replace(/-/g, ' '));
    const named = (title.length && title.every(w => heard.has(w)) ? 10 : 0) + (poster.some(w => heard.has(w)) ? 10 : 0);
    return { id: t.id, score: named + new Set(nameWords(text).filter(w => w.length > 4 && heard.has(w))).size };
  }).sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  return best && best.score >= 2 && best.score >= (next?.score ?? 0) + 2 ? best.id : undefined;
}

const namesThing = (text: string, name: string) => { const heard = new Set(nameWords(text)); return nameWords(name).some(w => heard.has(w)); };

/** Whether an accept or a give is something the moment holds. Every listed job reads as "the job" to the classifier, and
 * "take my coin" as handing over whatever is carried (autoplay 2026-11-22: a clerk's guard job taken as someone else's
 * quest, a notice nobody read taken, a potion given for a fee). A job counts when the one offering it is the one being
 * talked with, or its name was heard in the recent chat; a notice when the board was just read or its poster named; a
 * give when the player's words name the item. Without `said`/`recent` (a probe) nothing is held back. */
export function putToParty(scene: ClassifierScene, c: ActionCommand, said?: string, recent?: string): boolean {
  if ((c.cmd === 'give' || c.cmd === 'use') && said !== undefined) return namesThing(said, (scene.carries[c.item ?? ''] ?? c.item ?? '').replace(/ ×\d+$/, ''));
  // A spell is cast in words that say so — its name, or casting at all (autoplay 2026-11-25: "I knock on the workshop
  // door and wait" came back as Cure Wounds).
  if (c.cmd === 'cast' && said !== undefined) return namesThing(said, c.spell ?? '') || /\b(?:cast|casts|casting|spell|incantation|cantrip)\b/i.test(said);
  // A board read is the player's words about the board ("keep watch until 8" came back as a read, autoplay 2026-11-23).
  if (c.cmd === 'read' && said !== undefined && scene.here.some(t => t.id === c.target && t.kind === 'board')) return BOARD_WORDS.test(said);
  if (c.cmd !== 'accept' || recent === undefined) return true;
  const offer = scene.here.find((t): t is Extract<SceneThing, { kind: 'offer' }> => t.kind === 'offer' && t.id === c.offer);
  if (!offer) return true; // an unknown id is the validity check's
  const heard = `${recent}\n${said ?? ''}`;
  if (offer.giver && scene.talkingWith && toSlug(scene.talkingWith) === offer.giver) return true;
  // The game's own read line, not the word "missive": a place's description names its board (autoplay 2026-11-23).
  // A notice is taken by naming it — its poster, or words of its text — once the board's been read ("Julian nods, tying
  // the rope tighter" came back as taking a notice nobody named, autoplay 2026-11-23).
  // The poster named in the player's own line, never just in the recent chat: a poster the DM keeps naming made every
  // "I'll head down that street" a take of their notice (autoplay 2026-11-24).
  // Naming the poster takes their notice only with the job in the words (autoplay 2026-11-25: "I glare at Mara — I'll take
  // this cellar myself" took her notice, and so did "Safe travels, Mara" just after a board read). Right after a read,
  // the notice's own text names it (noticeNamed).
  if (offer.id.startsWith('notice:')) return (said !== undefined && namesThing(said, (offer.giver ?? offer.id.slice('notice:'.length)).replace(/-/g, ' ')) && JOB_WORDS.test(said)) || (BOARD_READ.test(recent) && said !== undefined && TAKES_ON.test(said) && noticeNamed(scene, said) === offer.id); // its text, only as the clear winner
  return namesThing(heard, offer.name.split(':')[0]!);
}

export function fromClassifier(scene: ClassifierScene, answer: { intent?: string; commands?: ActionCommand[] }, said?: string, recent?: string): ActionVerdict {
  const offers = new Set(scene.here.filter(t => t.kind === 'offer').map(t => t.id));
  const boardHere = scene.here.find(t => t.kind === 'board');
  const known = new Set([...scene.here.map(t => t.id), ...Object.keys(scene.carries), 'area', 'self']);
  const backups: ActionCommand[] = [];
  const backed = <C extends ActionCommand>(c: C): C => { backups.push(c); return c; };
  // Providers that don't enforce the schema (DeepSeek's plain JSON mode) aren't held to its maxItems.
  // Talking again to the one they're already talking with is no new talk: dropped, the rest of the turn kept.
  const commands = (answer.commands ?? []).slice(0, MAX_COMMANDS).map((c): ActionCommand =>
    c.cmd === 'roll' ? { ...c, cmd: 'check' }
    : c.cmd === 'take' && offers.has(c.from ?? '') ? { cmd: 'accept', offer: c.from! } : c)
    // In talk with a poster, a deal is the job they offer, not their notice on the board (classifier-probe: "Deal" took
    // Mara's notice 2 runs in 5, her job the rest).
    .map((c): ActionCommand => { const job = c.cmd === 'accept' && c.offer?.startsWith('notice:') && scene.talkingWith && c.offer === `notice:${toSlug(scene.talkingWith)}` ? scene.here.filter(t => t.kind === 'offer' && !t.id.startsWith('notice:') && t.giver === toSlug(scene.talkingWith!)) : []; return job.length === 1 ? { cmd: 'accept', offer: job[0]!.id } : c; })
    // Looking a board over for what's posted is the game's read, though the words say "examine" or "search".
    .map((c): ActionCommand => (c.cmd === 'check' && (c.skill === 'Investigation' || c.skill === 'Perception') && boardHere && said !== undefined && POSTINGS.test(said)) ? { cmd: 'read', target: boardHere.id } : c)
    // A grab of what the speaker already carries, held out to someone ("Mara! Here, take this, it's a gift") is a give
    // to them (autoplay 2026-11-25: the torch came back a grab, and Penny "took" her own torch).
    .map((c): ActionCommand => { const item = c.cmd === 'grab' && said !== undefined && HANDS_OVER.test(said) ? carriedNamed(scene, c.thing ?? '') : undefined; const to = item && receiverOf(scene, answer.commands ?? [], said!); return item && to ? { cmd: 'give', item, to } : c; })
    // Taking what is already in hand is no new pickup ("I take the brass key" just after it was handed over made two).
    .filter(c => c.cmd !== 'grab' || said === undefined || !carriedNamed(scene, c.thing ?? '') || /\b(?:another|second|spare|extra|more|fresh)\b/i.test(said))
    .filter(c => c.cmd !== 'talk' || !scene.talkingWith || scene.nearby || !namesPlace(c.to ?? '', scene.talkingWith))
    // A job, notice or item the moment doesn't hold is dropped, the rest of the turn kept.
    .filter(c => putToParty(scene, c, said, recent))
    // An accept of an offer nobody listed is no accept — dropped, so the backups below still take the one the words name
    // (autoplay 2026-11-25: "I pull Oren Beck's notice free" came back as an accept of a made-up id, and the turn as other).
    .filter(c => c.cmd !== 'accept' || offers.has(c.offer ?? ''))
    // A recruit is an ask to come along, in some words of it (autoplay 2026-11-25: "I follow your lead, Mara" and "if you
    // know a ranger, I'll pay them double" each recruited the one being talked with).
    .filter(c => c.cmd !== 'recruit' || said === undefined || ASKS_ALONG.test(said))
    // The same command twice is one: two takes of one notice ran at once, and the second raced the first's writes (its
    // poster's address never reached the map — autoplay 2026-11-23).
    .filter((c, i, all) => all.findIndex(d => JSON.stringify(d) === JSON.stringify(c)) === i);
  // Backup for taking a notice (MISSIVE_TAKE): right after a board read, a line that names one notice and takes it on
  // takes it, whatever the classifier called it ("I read the notice for X and say I'll do it" came back as another read,
  // "I tuck the notice into my pouch" as other — autoplay 2026-11-23).
  const notice = said !== undefined && recent !== undefined && BOARD_READ.test(recent) && TAKES_ON.test(said) && !commands.some(c => c.cmd === 'accept') ? noticeNamed(scene, said) : undefined;
  if (notice) return { act: true, commands: [{ cmd: 'accept', offer: notice }] };
  // A backup the classifier didn't call an act takes the turn: the classifier's own commands go, and each backup after
  // it adds its own ("Safe travels, Mara — I'll be waiting when the shift ends" got the talk backup alone, and the wait
  // never ran — experiments/classifier-probe).
  let forced = false;
  const force = () => { if (!forced && (answer.intent !== 'act' || !commands.length)) { commands.length = 0; forced = true; } return forced; };
  // Backup for taking a job in talk (QUEST_ADD): a deal struck with the one offering it ("I'll take thirty gold",
  // "deal", "I'll do it") takes their job — the only one they offer — whatever the classifier called it (autoplay
  // 2026-11-24: the price agreed, the job never opened).
  const theirs = scene.talkingWith && said !== undefined && !commands.some(c => c.cmd === 'accept') && COMMITS.test(said)
    ? scene.here.filter(t => t.kind === 'offer' && t.giver === toSlug(scene.talkingWith!)) : [];
  // Their job, not their notice on the board: in talk the deal is the job they're offering (the probe's "Deal" found both).
  if (theirs.some(t => !t.id.startsWith('notice:'))) theirs.splice(0, theirs.length, ...theirs.filter(t => !t.id.startsWith('notice:')));
  if (theirs.length === 1) {
    force();
    commands.push(backed({ cmd: 'accept', offer: theirs[0]!.id }));
  }
  // Backup for recruiting: asking the one being talked with to come along runs the recruit rules, whatever the
  // classifier called it (autoplay 2026-11-25: "I want you to come with me down to that cellar" came back as talk, and
  // the DM walked her along with no roll and no party place). A threat in the ask is Intimidation, else Persuasion.
  // Not talking yet, the ask names who ("Mara Doss? You're coming with me") — the talk starts with them and the ask is
  // the recruit (autoplay 2026-11-25).
  // Or the classifier's own talk this turn names them ("You're Mara Doss, right? I need you to come with me" came back as
  // a talk alone, autoplay 2026-11-25).
  const talkTo = commands.find(c => c.cmd === 'talk')?.to;
  const named = said !== undefined && !scene.talkingWith && !scene.dungeon ? addressed(scene, said) ?? talkTo : undefined;
  const along = said !== undefined && !commands.some(c => c.cmd === 'recruit' || c.cmd === 'dismiss') && COMES_ALONG.test(said)
    && (scene.talkingWith ? [undefined, scene.talkingWith].includes(addressed(scene, said)) : !!named && !talksToParty(scene, named));
  if (along) {
    const recruit = { cmd: 'recruit', approach: THREATENS.test(said) ? 'Intimidation' : 'Persuasion' } as const;
    const start = named ? [{ cmd: 'talk', to: named } as const] : [];
    if (force()) commands.push(...start);
    commands.push(backed(recruit)); start.forEach(backed); // the talk it needs stands with it
  }
  // Backup for asking the way: "where can I find Beryl Finch?" with no directions command left the DM to make up
  // where she was (autoplay 2026-11-24). Only a target with a proper name — "where she sells honey" is the DM's.
  // Backup for starting a talk: a line that speaks to someone here by name ("Mara, …", "I say to Mara …") talks with
  // them — never started, recruiting and handing in had nobody to happen with (autoplay 2026-11-24).
  // Someone here, asked the way to or asked after, is met — the talk is with them, never a search or directions
  // (autoplay 2026-11-25: at Mara's own Weigh House, "do you know where Mara Doss might be?" walked the party off to a
  // stall that wasn't there, and "have you seen Tessa Brant?" at Candle Court bought word of her from an innkeeper).
  const present = (name?: string) => name ? scene.here.find(t => t.kind === 'person' && !t.party && (toSlug(t.name) === toSlug(name) || t.id === toSlug(name))) : undefined;
  const met = scene.dungeon ? undefined : commands.filter(c => c.cmd === 'directions').map(c => present(c.to)).find(Boolean) ?? (said !== undefined ? present(askedAfter(scene, said)) : undefined);
  if (met && !talksToParty(scene, met.name) && (!scene.talkingWith || toSlug(scene.talkingWith) !== toSlug(met.name))) {
    for (let i = commands.length; i--;) if ((commands[i]!.cmd === 'talk' || commands[i]!.cmd === 'directions') && !present(commands[i]!.to) || commands[i]!.cmd === 'directions') commands.splice(i, 1);
    force();
    if (!commands.some(c => c.cmd === 'talk')) commands.unshift(backed({ cmd: 'talk', to: met.name }));
  }
  const to = said !== undefined && !commands.some(c => c.cmd === 'talk') ? addressed(scene, said) : undefined;
  if (to && (!scene.talkingWith || toSlug(scene.talkingWith) !== toSlug(to))) {
    // Called plain talk, it is still the talk moving to them (veyr-c3 2026-11-25: "I say to Mara …" left the talk on
    // Edrin, and "shall we go together?" recruited him).
    if (!scene.dungeon && !talksToParty(scene, to)) force();
    commands.unshift(backed({ cmd: 'talk', to }));
  }
  // Backup for giving: a thing the speaker carries, named, held out to the one they talk with or name ("Here, take this as
  // a gift" came back as a talk alone, autoplay 2026-11-25 — the narrator's tags moved it, the game's give never ran).
  const held = said !== undefined ? Object.entries(scene.carries).find(([, n]) => namesThing(said, n.replace(/ ×\d+$/, '')))?.[0] : undefined;
  const receiver = held && !commands.some(c => c.cmd === 'give') && HANDS_OVER.test(said!) ? receiverOf(scene, commands, said!) : undefined;
  if (held && receiver) {
    force();
    commands.push(backed({ cmd: 'give', item: held, to: receiver }));
  }
  // Backup for drinking or eating one of their own usable things, named ("I uncork the Potion of Healing and take a sip"
  // came back as other — the narrator spent it and nothing healed, autoplay 2026-11-25).
  const drunk = said !== undefined && !receiver && !commands.some(c => c.cmd === 'use') && CONSUMES.test(said) ? scene.usable.find(id => namesThing(said, (scene.carries[id] ?? '').replace(/ ×\d+$/, ''))) ?? onlyDraught(scene, said) : undefined;
  if (drunk) {
    force();
    commands.push(backed({ cmd: 'use', item: drunk, on: 'self' }));
  }
  // Backup for waiting: the speaker settling in till a plain clock time waits — a "keep watch" roll beside it is the
  // wait (autoplay 2026-11-25: "I'll wait by the weigh table once the watch departs at 19:30" came back a Perception roll).
  // A time the words make plain beats the classifier's own wait (classifier-probe: "until half-past eight" with the
  // meeting at 20:30 came back a wait till 08:30 three runs in five).
  // Waiting on "something to come" with nothing set to come is no wait — the DM's, not eight hours skipped (classifier-
  // probe: "I knock on the door and wait for him to answer" came back a wait till the next event 2 runs in 5).
  const said_ = !scene.dungeon && !talking(scene) && said !== undefined ? selfWaitUntil(said, scene.pending) : undefined;
  const until = said_ === 'event' && !scene.pending?.length ? undefined : said_;
  if (until && !commands.some(c => c.cmd === 'wait' && (c.until === until || until === 'event'))) {
    for (let i = commands.length; i--;) if (commands[i]!.cmd === 'check' || commands[i]!.cmd === 'talk' || commands[i]!.cmd === 'wait') commands.splice(i, 1); // a word to them in passing
    force();
    commands.push(backed({ cmd: 'wait', until }));
  }
  // Backup for going somewhere: the speaker's own move to a place of the town listed here, by its name ("I thank him
  // and head straight for the sign that reads 'Candle Court'" came back as other, autoplay 2026-11-25). Travel ends a talk.
  // A building rolled for a kind word ("walk toward the inn") gives way to the listed place the same line sets off for
  // by name (classifier-probe: "noting 'The Split Bell' … and walk toward the inn" made up an inn 2 runs in 5).
  const rolled = commands.findIndex(c => c.cmd === 'travel' && !!c.into);
  const dest = scene.town && said !== undefined && !commands.some((c, i) => i !== rolled && ['travel', 'leave', 'explore', 'wait'].includes(c.cmd)) ? placeGoneTo(scene, said) : undefined;
  if (dest) {
    if (rolled >= 0) commands.splice(rolled, 1);
    force();
    commands.push(backed({ cmd: 'travel', to: dest }));
  }
  const asked = scene.town && !met && said !== undefined && !commands.some(c => c.cmd === 'directions') ? whereTo(said) : undefined;
  if (asked) {
    force();
    commands.push(backed({ cmd: 'directions', to: asked }));
  }
  if (forced) return { act: true, commands: [...commands.filter(c => c.cmd === 'talk').slice(0, 1), ...commands.filter(c => c.cmd !== 'talk')] };
  const valid = commands.every(c => fits(c));
  // A backup's own command stands when the classifier's beside it doesn't (autoplay 2026-11-25: "I'm going down — come
  // with me" came back with a move that failed, and the recruit went with it). Backups only add what the words plainly say.
  if (!valid && backups.length) return { act: true, commands: [...backups.filter(c => c.cmd === 'talk').slice(0, 1), ...backups.filter(c => c.cmd !== 'talk')] };
  function fits(c: ActionCommand): boolean { return [c].every(c => Object.entries(c).every(([k, v]) => k === 'cmd' || k === 'skill' ? true : k === 'spell' ? (scene.spells ?? []).includes(v) : k === 'until' ? waitTarget(v, 0) !== null && (v !== 'event' || !!scene.pending?.length) : k === 'thing' || k === 'into' || k === 'answer' || (k === 'to' && (c.cmd === 'talk' || c.cmd === 'directions')) ? !!v.trim() : k === 'approach' ? APPROACHES.includes(v as Approach) : known.has(v))
    && (c.cmd !== 'check' || SKILLS.includes(c.skill ?? '')) && (c.cmd !== 'use' || scene.usable.includes(c.item ?? ''))
    && (c.cmd !== 'recruit' || ((!!scene.talkingWith || commands.some(x => x.cmd === 'talk')) && APPROACHES.includes(c.approach as Approach)))
    && (c.cmd !== 'travel' || !talking(scene))
    && (c.cmd !== 'wait' || (!scene.dungeon && !talking(scene)))
    && (c.cmd !== 'travel' || said === undefined || !scene.here.some(t => t.id === c.to && t.kind === 'place') || namesPlace(said, scene.here.find(t => t.id === c.to)!.name))
    && (!c.into || said === undefined || pointsAtBuilding(said, c.into)
      || scene.here.some(t => t.kind === 'place' && namesPlace(c.into!, t.name) && namesPlace(said, t.name)))
    && (c.cmd !== 'help' || scene.here.some(t => t.id === c.to && t.kind === 'person' && t.party))
    && (c.cmd !== 'dismiss' || scene.here.some(t => t.id === c.ally && t.kind === 'ally'))
    && (c.cmd !== 'leave' || !!scene.dungeon || (!!scene.town && !talking(scene) && (said === undefined || leavesTown(said))))
    && (c.cmd !== 'explore' && !c.into || (!!scene.town && !talking(scene)))
    && (c.cmd !== 'directions' || !!scene.town)
    && (!['answer', 'hint', 'reveal'].includes(c.cmd) || !!scene.puzzle)
    && (c.cmd !== 'commission' || !!scene.shop)
    && (c.cmd !== 'shop' || !!scene.shop || talksTrade(scene))
    && (c.cmd !== 'talk' || (!scene.dungeon && !talksToParty(scene, c.to ?? '')))
    && (c.cmd !== 'cast' && c.cmd !== 'use' || !c.on || c.on === 'self' || scene.here.some(t => t.id === c.on && t.kind === 'person' && t.party))); }
  // Mid-talk a question is the NPC's to answer, not "nothing new found": gpt-oss-20b kept calling "do you know where the
  // key is?" to Nell an "ask" whatever the talk rules said (experiments/recruit-intent).
  // Asking the way is the game's to answer even when the classifier calls it a question — mid-talk gpt-oss-20b says
  // "ask" for "where does … live?" most runs (experiments/town-explore, 2026-11-20).
  const way = commands.filter(c => c.cmd === 'directions');
  // Reading the board with a question on the end ("I skim the notices — what can I do?") still reads it: called a
  // question, the board never opened and the DM read out notices it made up (autoplay 2026-11-24).
  if (answer.intent !== 'act' && boardHere && said !== undefined && BOARD_WORDS.test(said) && READS.test(said) && !commands.length) return { act: true, commands: [{ cmd: 'read', target: boardHere.id }] };
  if (answer.intent === 'ask' && scene.town && way.length && valid) return { act: true, commands: way };
  if (answer.intent === 'ask' && talking(scene)) return { act: false, commands: [] };
  if (answer.intent === 'ask') return { act: false, commands: [], question: true, note: `${scene.speaker} is asking, not acting: answer the question from what is plainly there and what has happened — no roll, and nothing new found.` };
  const board = commands.find(c => c.cmd === 'read' && scene.here.some(t => t.id === c.target && t.kind === 'board'));
  // The game shows the board itself (actions.ts): the overlay opens for the reader, the chat gets one line.
  // Asking the way in the same breath still gets the way — first, since the board read ends the turn's commands
  // ("where is the House of Stout? I glance over the board again" lost its directions, autoplay 2026-11-23).
  // A notice taken in the same breath is the turn: taking it is past reading it (classifier-probe: "I pull Oren Beck's
  // notice free from the board" came back read + accept, and the read ended the turn without the take).
  const took = commands.filter(c => c.cmd === 'accept' && c.offer?.startsWith('notice:'));
  if (board && valid && took.length) return { act: true, commands: took };
  // Just read, a line that speaks to someone is the talk, not one more read (autoplay 2026-11-25: "I read the notice
  // again… 'Mara Doss, I saw your posting — tell me what you need'" read the board a third time).
  if (board && valid && recent !== undefined && BOARD_READ.test(recent) && commands.some(c => c.cmd === 'talk')) return { act: true, commands: commands.filter(c => c !== board) };
  // So is setting off elsewhere: the board is left behind, not read (classifier-probe: "noting the notice … and walk
  // toward" came back a read 3 runs in 5, and the read ended the turn where the walk was).
  const goes = commands.filter(c => c.cmd === 'travel');
  if (board && valid && goes.length) return { act: true, commands: goes };
  if (board && valid) return { act: true, commands: [...commands.filter(c => c.cmd === 'directions'), board] };
  // Going there is travel: "is there a smithy? I go in" asks nothing of anyone.
  const going = commands.some(c => ['travel', 'leave', 'explore'].includes(c.cmd));
  const run = going ? commands.filter(c => c.cmd !== 'directions') : commands;
  const act = answer.intent === 'act' && run.length > 0 && valid && !run.some(c => c.cmd === 'read');
  return { act, commands: act ? run : [] };
}

/** The classifier call. Any failure — a refused or unparseable reply, twice — is "other": the DM handles the line. */
export async function classifyAction(provider: StoryProviderAdapter, scene: ClassifierScene, recent: string, said: string): Promise<ActionVerdict> {
  const messages: ChatMessage[] = [{ role: 'user', content: `Recent chat:\n${recent}\n\nThe message to decide — ${scene.speaker}: "${said}"` }];
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const raw = await provider.chat(classifierPrompt(scene), messages, { name: 'action', schema: classifierSchema(scene) });
      // Providers that can't force the schema may still wrap the object in a fence or a sentence.
      const json = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1);
      return fromClassifier(scene, JSON.parse(json) as { intent?: string; commands?: ActionCommand[] }, said, recent);
    } catch (err) {
      if (attempt === 2) logError('actionClassifier:classifyAction', err);
    }
  }
  // No answer at all is "other": the backups still read the words (classifier-probe: a failed call lost a plain wait).
  return fromClassifier(scene, { intent: 'other', commands: [] }, said, recent);
}

/** The lines before the player's turn, as text to read rather than a conversation to join. */
export const recentChat = (before: ChatPayload[]) =>
  before.slice(-6).map(m => `${m.senderName}: ${m.text.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n');

/** The recruited NPCs whose owner is one of `owners` (the speaker and the party members with them) — summons aren't sent away. */
async function alliesWith(cid: string, owners: (string | undefined)[]): Promise<SceneThing[]> {
  return (await loadPartyAllies(cid)).filter(a => !a.summonedBy && owners.includes(a.ownerId)).map(a => ({ kind: 'ally', id: a.id, name: a.name }));
}

const titleCase = (slug: string) => slug.split('-').map(w => (w[0] ?? '').toUpperCase() + w.slice(1)).join(' ');

/** The scene from real game state, by id: in a dungeon, the speaker's room — its discovered loot (with what's
 * known inside), objects and the party standing in the dungeon; in the open world, the group's place, the town's
 * known places, the people in scene, the jobs on offer there and the town's notices. */
export async function buildClassifierScene(cid: string, speaker: string, audience: ChatAudience, dungeon?: Dungeon): Promise<ClassifierScene> {
  const chars = await listCharacters(cid);
  const me = chars.find(c => c.name.trim().toLowerCase() === speaker.trim().toLowerCase());
  const carries = Object.fromEntries((me?.inventory ?? []).map(i => [i.id, i.quantity > 1 ? `${i.name} ×${i.quantity}` : i.name]));
  const usable = (me?.inventory ?? []).filter(isConsumable).map(i => i.id);
  const spells = me?.spells ?? [];
  const here: SceneThing[] = [];

  if (dungeon) {
    const pos = dungeon.positions?.[speaker];
    const room = pos ? roomAt(dungeon, pos.gx, pos.gy) : undefined;
    const inside = (x: number, y: number) => !!room && inRoom(room, x, y);
    for (const e of dungeon.entities) {
      if (!e.discovered || !inside(e.x, e.y)) continue;
      // Locked: what's inside stays unknown until it's opened (it's an obstacle too, below).
      if (e.type === 'loot') here.push({ kind: 'container', id: e.id, name: e.locked ? `${e.name} (locked)` : e.name, contents: e.locked ? [] : e.contents ?? [] });
      else if (e.type === 'object') here.push({ kind: 'object', id: e.id, name: e.name });
    }
    // Locked doors and blocking seals in the room or beside the speaker: forcing one is a roll at it (dungeon/obstacle.ts).
    for (const e of dungeon.entities) {
      if (!e.discovered || obstacleBase(e) === undefined || !pos || !(inside(e.x, e.y) || feetToEntity(pos, e) <= 10)) continue;
      // What dropped over it is what the players call it ("the portcullis", "the gate").
      const blocker = dungeon.entities.find(t => t.trap?.locksDoorId === e.id && t.trap.sprung)?.name;
      here.push({ kind: 'obstacle', id: e.id, name: `${e.name} (${e.type === 'loot' ? 'locked' : e.type !== 'door' ? 'blocking the way' : e.doorState === 'sealed' ? 'barred from the far side' : 'locked'}${blocker ? ` — ${blocker} has dropped over it` : ''})` });
    }
    for (const c of chars) if (c.name !== me?.name && dungeon.positions?.[c.name]) here.push({ kind: 'person', id: c.id, name: c.name, party: true });
    // A conversation inside a dungeon is the group's scene state, as in the open world — it's what makes `recruit` possible.
    const manifest = await readManifest(cid);
    const talkingWith = manifest ? (await sceneFor(cid, manifest, await audienceTracks(cid, audience))).conversation?.npc : undefined;
    // No talk open, but the one on the party's side is right there, nothing shut between: Castle Black test 4 talked to Nell through her bars
    // for five turns with no conversation ever opened, so "will you come with me?" was never a recruit and she never joined.
    // Any shut door between counts, bars included: asked through her cell's bars, she can't come yet.
    const blocked = closedDoorCells(dungeon, { forMovement: true, doorsOnly: true });
    const near = !talkingWith && pos ? dungeon.entities.filter(e => e.type === 'creature' && e.discovered && onPartySide(e)
      && Math.max(Math.abs(e.x - pos.gx), Math.abs(e.y - pos.gy)) <= PLAYER_SIGHT_RADIUS && hasLineOfSight(dungeon.cells, pos.gx, pos.gy, e.x, e.y, blocked)) : [];
    const ask = talkingWith ? { talkingWith } : near.length === 1 ? { talkingWith: near[0]!.name, nearby: true as const } : {};
    // The one talked with is someone here to hand things to: "take this torch and wait" to Nell had no one to give to, so it came back a grab.
    if (ask.talkingWith) here.push({ kind: 'person', id: toSlug(ask.talkingWith), name: ask.talkingWith });
    here.push(...await alliesWith(cid, [me?.id, ...here.filter(t => t.kind === 'person' && t.party).map(t => t.id)]));
    const atPuzzle = puzzleBy(dungeon, speaker);
    const puzzle = atPuzzle ? { sees: atPuzzle.layer.spotlight, options: atPuzzle.layer.options } : undefined;
    return { speaker, place: room ? `${room.name} (${dungeon.name})` : dungeon.name, ...ask, here, carries, usable, spells, dungeon: true, ...(puzzle ? { puzzle } : {}) };
  }

  const [manifest, map, groups] = await Promise.all([readManifest(cid), readWorldMap(cid), getPartyGroups(cid)]);
  const tracks = await audienceTracks(cid, audience);
  const scene = manifest ? await sceneFor(cid, manifest, tracks) : null;
  const track = await groupTrack(cid, tracks);
  const placeSlug = scene?.currentLocation ?? null;
  const placeName = (placeSlug && map?.locations[placeSlug]?.name) ?? (placeSlug ? titleCase(placeSlug) : 'open country');

  for (const npc of scene?.npcs ?? []) here.push({ kind: 'person', id: npc, name: titleCase(npc) });
  // Those whose home is this place are here to be spoken to, though the scene hasn't named them yet (autoplay
  // 2026-11-25: "Mara Doss! Where are you?" at her own Weigh House was a search, and no talk ever opened with her).
  if (placeSlug) for (const npc of await listEntitySlugs(cid, 'npc')) {
    if (here.some(t => t.id === npc)) continue;
    const md = await readEntity(cid, 'npc', npc, ['profile']);
    if (md?.match(/\*\*Found at:\*\*\s*\[\[([^\]]+)\]\]/)?.[1] === placeSlug) here.push({ kind: 'person', id: npc, name: md.match(/^# (.+)$/m)?.[1]?.trim() ?? titleCase(npc) });
  }
  for (const c of chars) if (c.name !== me?.name && trackOf(groups, c.name) === track) here.push({ kind: 'person', id: c.id, name: c.name, party: true });

  if (map) {
    const town = trackTown(map, track) ?? settlementOf(map, placeSlug);
    for (const [slug, loc] of Object.entries(map.locations)) {
      // Any place of the town the party can see on its map — heard of (known) or shown (revealed): "heading for the Split
      // Bell", on the town map from the start but never heard of, was no place to go (autoplay 2026-11-25).
      if (slug !== placeSlug && isVisibleLocation(loc) && town && slug !== town && settlementOf(map, slug) === town) here.push({ kind: 'place', id: slug, name: loc.name });
    }
    const board = town ? await ensureBoard(cid, map, town) : null;
    if (board) {
      if (board === placeSlug) here.push({ kind: 'board', id: `board:${board}`, name: 'the missive board' });
      for (const m of parseBoard(await readEntity(cid, 'location', board, ['missive-board'])).missives) {
        here.push({ kind: 'offer', id: `notice:${toSlug(m.poster)}`, name: `notice by ${m.poster}: ${m.text} (${m.reward})`, giver: toSlug(m.poster) });
      }
    }
  }
  // Jobs hooked to this place or the people in it, not yet taken.
  if (placeSlug) {
    const ids = (await Promise.all([readEntityQuestIds(cid, 'location', placeSlug), ...(scene?.npcs ?? []).map(n => readEntityQuestIds(cid, 'npc', n))])).flat();
    for (const q of await readQuestsById(cid, ids)) {
      if (q.status === 'undiscovered') here.push({ kind: 'offer', id: q.id, name: `${q.name}: ${q.description}`, ...(q.relatedNpc ? { giver: q.relatedNpc } : {}) });
    }
  }
  here.push(...await alliesWith(cid, [me?.id, ...here.filter(t => t.kind === 'person' && t.party).map(t => t.id)]));
  const inTown = !!map && !!trackTown(map, track);
  const shop = !!placeSlug && !!(await shopTrades(cid, placeSlug)).length;
  const now = manifest?.worldTimeSecs ?? 0, clock = (t: number) => `${String(Math.floor(t % 86400 / 3600)).padStart(2, '0')}:${String(Math.floor(t % 3600 / 60)).padStart(2, '0')}`;
  const pending = (await readEvents(cid).catch(() => [])).filter(e => e.status === 'PENDING').flatMap(e => e.triggers.flatMap(t => t.world_time_reached !== undefined && t.world_time_reached > now && t.world_time_reached - now <= 86400 ? [clock(t.world_time_reached)] : []));
  return { speaker, place: placeName, ...(scene?.conversation ? { talkingWith: scene.conversation.npc } : {}), here, carries, usable, spells, ...(inTown ? { town: true as const } : {}), ...(shop ? { shop: true as const } : {}), partyNames: chars.map(c => c.name), ...(pending.length ? { pending } : {}) };
}
