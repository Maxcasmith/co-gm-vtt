import type { BossLoot } from 'shared';
import { attackAverage, attackDamages, Weapon, pickRune, runeItem, stampWeaponKind } from 'shared';
import type { Creature } from '../domain/creature.ts';
import type { Encounter, Participant } from '../domain/encounter.ts';
import { getCharacter, getConfig } from '../storage.ts';
import { getFeatureProvider, hasFeatureProvider } from '../providers/index.ts';
import { dungeonOf, fightDungeon, positionsOf, toFight } from '../state.ts';
import { readChatLog, saveDungeon } from '@/storage.ts';
import { earnNemesis } from '@/nemesis/gate.ts';
import { randomUUID } from 'crypto';
import { postChat } from '../partyGroups.ts';
import { logDebug, logError } from '../logger.ts';
import { parseLlmJson } from '../utils/llmJson.ts';
import { rollDice } from './dice.ts';
import { tokenKey } from './ai/planEvaluator.ts';
import { advanceTurn, addToTurnOrder, turnPayload } from './runtime/lifecycle.ts';
import { applyDamageToPlayer, claimVictory, creatureDied } from './runtime/damage.ts';
import { leaveFight } from './parley.ts';
import { clearBattlefield } from './battlefield.ts';
import { broadcastDungeon, nearbyObjects, roomAt } from '../dungeon/index.ts';
import { applyEffects } from '../effects.ts';
import { ALL_SPELLS } from '@/routes/spells.ts';
import type { KillVia } from '@/weaponLegend.ts';
import { LIGHTING } from '@/clearProse.ts';

/**
 * Finish Him — a boss at 0 HP doesn't just drop. The fight freezes into its finale state (the combat HUD gives way to the
 * fatality meter, nobody moves) and the adventure log runs the boss's last stand, one PC at a time. Every reply is
 * judged as story — fifty yes/no questions in five categories (FINALE_CHECKLIST), averaged into Powered by the Apocalypse's
 * three tiers. Strong: the meter climbs. Weak: it climbs, but at a cost — the danger lands for real (damage, never below
 * 1 HP). Miss: the meter falls and the danger lands the same; "I kill him" too early is turned aside in the story and
 * misses. Easy to fill — play along and it climbs. A question takes no attempt — it's answered in the story and handed back.
 *
 * +1: the killer gets "How would you like to do this?" and the boss dies on their answer — then victory, or the fight
 * resumes if anything else is still up. −1, or the attempt cap reached at 0 or below: the boss comes back — a hit on
 * every standing PC (never below 1 HP) — then, by its nerve, either flees (and becomes a nemesis) or makes a last stand
 * with a quarter of its HP back; when that last stand falls, it goes straight to "How would you like to do this?".
 *
 * The engine asks every question and owns every number; the model writes the story and scores the replies.
 */

/** Meter step per judged reply — five successes from 0 reach +1. */
export const STEP = 0.2;
/** Replies before the meter is called either way: this, or one per standing PC if that's more — room for a long finale. */
export const MIN_CAP = 12;
/** The tiers, on the checklist's average (0-10 yeses per category): Powered by the Apocalypse's 10+ / 7-9 / 6-. Weak is low
 * on purpose — playing along is enough to climb, at a cost. */
export const STRONG = 7;
export const WEAK = 4;
/** Fiction first: a reply that doesn't act on the danger is no move at all, however believable — "I roll around crying"
 * scored all yes on grounded (it's possible) and dragged its average into weak. Under this many facesDanger yeses, a miss. */
export const ACTS = 3;
/** A last stand comes back with this share of its HP. */
export const LAST_STAND_HP = 0.25;

export interface Cinematic {
  bossId: string;
  bossName: string;
  appearance: string;
  /** The standing PCs in turn, the killer first — whose reply the finale waits on rotates through it. */
  order: string[];
  /** Replies judged so far — the rotation's position, and what the cap counts. */
  attempts: number;
  cap: number;
  /** −1 … +1, starting at 0. */
  meter: number;
  /** It can talk (an intelligent creature, not a beast): it speaks to the heroes, more desperate every beat. */
  speaks: boolean;
  /** 'beats' while it's being fought out; 'kill' once +1 asks the killer "How would you like to do this?". */
  stage: 'beats' | 'kill';
  lastHitterId: string;
  /** What the killing blow was dealt with, when the killer is the one who struck it — fed to their weapon's legend once it dies. */
  lastHitVia?: KillVia;
  /** Where it's fought: the floor and the props around the boss — all the scene a beat may use (sceneOf). */
  scene: string;
  /** What it fights with — its attacks, actions and set pieces, less any a broken part took — the dangers a beat draws from. */
  moves?: string[];
  /** What has been said so far, for the next beat's prompt. */
  history: string[];
  /** The dangers the boss has put the heroes in, as the model named them — the last is the one the next beat carries on. */
  dangers: string[];
  /** A turn tried to end while frozen — it ends once the cinematic does. */
  advancePending: boolean;
  /** A beat is being written — a reply now would race it. */
  busy: boolean;
}

/** The blow that dropped a boss is told by its finale, not by a combat flavour line racing the opening beat. */
export function finaleTells(encounter: Encounter, result: { targetId: string; targetDead?: boolean | undefined }): boolean {
  return !!result.targetDead && !!encounter.findCreature(result.targetId)?.isBoss;
}

/** Whose answer the cinematic is waiting on, or undefined when it's frozen on narration. */
export function promptedId(c: Cinematic): string | undefined {
  if (c.busy) return undefined;
  return c.stage === 'kill' ? c.lastHitterId : c.order[c.attempts % c.order.length];
}

/** The rotation: the killer first, then round the standing PCs in turn order. */
export function beatOrder(standing: string[], lastHitterId: string): string[] {
  const at = Math.max(0, standing.indexOf(lastHitterId));
  return [...standing.slice(at), ...standing.slice(0, at)];
}

/** No language field exists: an intelligent creature that isn't a beast, ooze or plant is taken to speak (INT 6+). */
export function canSpeak(boss: Pick<Creature, 'stats' | 'creatureType'>): boolean {
  return boss.stats.int >= 6 && !['Beast', 'Ooze', 'Plant'].includes(boss.creatureType);
}

/** How far gone it is, by how many replies it has taken — each beat more desperate than the last. */
function desperation(c: Cinematic): string {
  const stages = ['still sure of its victory, cold and contemptuous', 'furious, the first cracks of fear showing', 'desperate — bargaining, threatening, raving', 'a cornered thing, all spite and terror'];
  return stages[Math.min(stages.length - 1, Math.floor(c.attempts / 2))]!;
}

function nearestTo(cid: string, boss: Participant, pcs: Participant[]): Participant | undefined {
  const positions = positionsOf(cid, boss.id);
  const b = positions[boss.id];
  const dist = (p: Participant) => { const q = positions[tokenKey(p)]; return b && q ? Math.max(Math.abs(q.gx - b.gx), Math.abs(q.gy - b.gy)) : Infinity; };
  return [...pcs].sort((x, y) => dist(x) - dist(y))[0];
}

/** What every client needs: whether the fight is in its finale state, whose line it waits on, and the fatality meter. */
export function cinematicState(encounter: Encounter): { active: boolean; promptedName: string | null; meter: number } {
  const c = encounter.cinematic;
  const id = c && promptedId(c);
  return { active: !!c, promptedName: id ? encounter.findParticipant(id)?.name ?? null : null, meter: c?.meter ?? 0 };
}

function emitPrompted(encounter: Encounter): void {
  toFight(encounter).emit('combat:cinematic', cinematicState(encounter));
}

/** The hero's spells and gear, off their sheet — what "grounded" is judged against. */
export async function heroKit(cid: string, p: Participant): Promise<HeroKit> {
  const char = await getCharacter(cid, p.id);
  const held = new Set(Object.values(char?.equipment ?? {}));
  // A renamed weapon keeps what it is: "Witch Killer" alone read as no whip at all.
  const kind = (i: { name: string; baseWeapon?: string }) => i.baseWeapon && !i.name.toLowerCase().includes(i.baseWeapon.toLowerCase()) ? ` ${i.baseWeapon.toLowerCase()}` : '';
  const gear = (char?.inventory ?? []).filter(i => i.quantity > 0).sort((a, b) => Number(held.has(b.id)) - Number(held.has(a.id))).map(i => `${i.name}${kind(i)}${held.has(i.id) ? ' (equipped)' : ''}`).slice(0, 15); // what's in hand first: a full pack mustn't push it out
  return { name: p.name, spells: char?.spells ?? [], gear };
}

/** One reply, as the judge read it. */
export interface FinaleJudgement {
  /** Out of character or asking for context ("what does the room look like?") — answered, not scored. */
  question: boolean;
  /** Ending the boss before the meter allows ("I kill him") — turned aside, and scored as a failure. */
  overreach: boolean;
  /** Each category: how many of its ten checklist questions the judge answered yes (FINALE_CHECKLIST). */
  playsAlong: number;
  facesDanger: number;
  /** facesDanger's first question — does the hero act at all? A no is a miss whatever the rest scored. */
  acts: boolean;
  grounded: number;
  addsToStory: number;
  /** Drama, sacrifice, spectacle, a line as the blow lands — what a finale is for. */
  style: number;
  /** Why it scored the reply so — logged beside the scores, for tuning what a 10 means. */
  reason?: string;
  /** Spells, gear or creatures the reply calls on that the hero doesn't have — the engine's check (whatsMissing). */
  missing: string[];
}

/** One thing a reply calls on, as the judge named it: a spell, an item, a creature, or just their body or the room. */
export interface Used { thing: string; kind: 'spell' | 'item' | 'creature' | 'body' | 'scene' }

/** Words that end the boss outright — the engine's own check, beside the judge's (which missed "…and he dies" on a small
 * model). Maiming isn't in it: an arm off is fine. */
const KILL_WORDS = /\b(kill(s|ed|ing)?|slay(s|ed)?|finish(es|ed)? (him|her|it|them) off|end(s|ed)? (him|her|it|them)|behead(s|ed)?|decapitat\w*|(cut|chop|take|lop)s? (off )?(his|her|its|their) head( off)?|(he|she|it|they) dies?|dead)\b/i;

export function overreaches(said: string): boolean {
  return KILL_WORDS.test(said);
}

export type ReplyKind = 'question' | 'move' | 'nothing';

/**
 * The first pass: is the reply a question about the moment (what they see, what is happening, who holds what), a move,
 * or nothing — not acting on the danger at all? One word back, so it's cheap; a reply that ends on a question mark is a
 * question whatever the call says. "Nothing" is a miss: the judge alone answered "does the hero act?" yes on a non-move
 * a third of the time, and its no is only one question of fifty. Unreadable or failed is a move — the judge decides.
 */
export async function readReply(provider: { complete(p: string): Promise<string> }, said: string, moment: string): Promise<ReplyKind> {
  if (asks(said)) return 'question';
  try {
    const reply = (await provider.complete(`In the finale of a D&D boss fight, the DM described this moment: "${moment}"
The player replied: "${said}"
Is the reply a QUESTION — asking what they see, what is happening or what something means, wanting the scene explained — a MOVE — attacking, defending, escaping, a spell, a trick, saying something in character, trying anything at all against the boss or the danger — or NOTHING — not acting on the danger at all: waiting, freezing, giving up, or busy with something unrelated to the fight? Answer with one word: question, move or nothing.`)).toLowerCase();
    const said1 = (['question', 'move', 'nothing'] as const).filter(k => new RegExp(`\\b${k}\\b`).test(reply));
    return said1.length === 1 ? said1[0]! : 'move';
  } catch {
    return 'move';
  }
}

/** A reply that ends on a question is asking, not acting — whatever the judge made of it. */
export function asks(said: string): boolean {
  return /\?["”']?\s*$/.test(said.trim());
}

export type Tier = 'strong' | 'weak' | 'miss';

/** A judged reply's tier: strong and weak climb the meter (weak at a cost), a miss falls — as does a kill too soon or a
 * move made with something they don't have. */
export function tierFor(j: FinaleJudgement): Tier {
  if (j.overreach || j.missing.length || !j.acts || j.facesDanger < ACTS) return 'miss';
  const avg = (j.playsAlong + j.facesDanger + j.grounded + j.addsToStory + j.style) / 5;
  return avg >= STRONG ? 'strong' : avg >= WEAK ? 'weak' : 'miss';
}

/**
 * The judge's checklist: ten yes/no questions a category, the score its count of yeses. A small model answers a plain
 * question the same way run after run where a 0-10 scale swung from 0 to 8 on the same reply (CheckEval, EMNLP 2025).
 */
export const FINALE_CHECKLIST = {
  playsAlong: [
    'Does it answer the moment just described?',
    'Does it stay in character — no rules talk, no out-of-game chatter?',
    "Does it treat the boss's latest move as having happened, rather than ignoring or undoing it?",
    'Is it aimed at the boss, or at the danger the boss just made?',
    'Does it fit where the hero is and what they can reach right now?',
    'Does it keep to what earlier replies changed (a dropped sword stays dropped, a wound stays)?',
    'Does it stay on this fight, with no detour?',
    'Would the table read it as a real answer to the moment, not a dodge?',
    'Does the hero do it themselves, rather than wishing it or waiting for it?',
    'Does it take the deadly moment seriously (a defiant joke counts)?',
  ],
  facesDanger: [
    'Does the hero act — not wait, hide, give up or do nothing?',
    'Is the action aimed at the threat in front of them?',
    'If it works, would it stop, break or escape the danger?',
    'Is it committed and decisive, not a hesitant try?',
    'Does it take the fight to the boss — a strike, grapple, spell or shove?',
    'Does it protect the hero or an ally from harm?',
    'Does it happen right now, this instant — not a plan for later?',
    'Does it show how it is done — the weapon, spell, limb or object?',
    'Does it go for a specific part or weak point (a hand, an eye, the jaw, a wing)?',
    'Does the hero take a risk to do it?',
  ],
  grounded: [
    'Is it physically possible for a hero of D&D fantasy?',
    'Does every spell or item do only what it really does, nothing more?',
    'Can it all happen in one moment of the fight?',
    'Does it use no more hands than the hero has free?',
    'Is it free of things appearing from nowhere?',
    'Does it fit the hero\'s position — held, on the floor, at arm\'s length?',
    "Does it keep to what is already true in the scene?",
    'Does it claim no more than the move could do?',
    'Would a DM at a real table allow it without argument?',
    'If it uses a spell, item or the room creatively, is that use plausible? (Yes if it uses none.)',
  ],
  addsToStory: [
    'Does it add a detail that was not in the moment before?',
    'Does it bring in a sense — a sound, smell, heat, light, a feeling on the skin?',
    "Does it change the scene — someone's position, the boss's body, the room?",
    'Does it leave a lasting mark — a wound, something broken, a new hazard?',
    'Is it specific, not generic ("I attack")?',
    'Does it use something in the room?',
    "Does it use what is known about the boss — its nature, a weakness, an earlier wound?",
    'Does it build on an earlier reply from this finale?',
    "Is it different from the hero's earlier replies, not a repeat?",
    'Does it give the DM something new to react to?',
  ],
  style: [
    'Is there a flourish — a showy, cinematic move?',
    'Is there a sacrifice — the hero gives up or risks something (blood, a weapon, their safety)?',
    'Do they speak a line aloud?',
    'If they speak, does the line fit the hero and the moment? (No if they say nothing.)',
    'Is it told with vivid, physical verbs?',
    'Would the players at the table react — cheer, wince or laugh?',
    "Does it show the hero's personality or feeling?",
    'Is it memorable — worth retelling after the session?',
    "Does it play to the hero's class, signature spell or gear?",
    'Is it bigger than an ordinary attack — worthy of a finale?',
  ],
} as const;
type Category = keyof typeof FINALE_CHECKLIST;
const CATEGORIES = Object.keys(FINALE_CHECKLIST) as Category[];

/** The yeses in a category's answers — ten booleans, or a "yynny…" string; anything else is the benefit of the doubt. */
export function yeses(answers: unknown): number {
  const list = typeof answers === 'string' ? [...answers.replace(/[^yn]/gi, '')].map(a => a.toLowerCase() === 'y') : Array.isArray(answers) ? answers.map(a => a === true || a === 'yes' || a === 'y') : undefined;
  return list?.length ? Math.round(list.slice(0, 10).filter(Boolean).length * 10 / Math.min(10, list.length)) : 5;
}

/** The first answer in a category — a boolean list or a "ynn…" string; unreadable is the benefit of the doubt. */
export function firstYes(answers: unknown): boolean {
  const first = typeof answers === 'string' ? answers.replace(/[^yn]/gi, '')[0] : Array.isArray(answers) ? answers[0] : undefined;
  return first === undefined || first === true || first === 'yes' || /^y$/i.test(String(first));
}

/** What the hero can do, for the judge's "grounded": their spells, what they carry and hold. */
export interface HeroKit { name: string; spells: string[]; gear: string[] }

const LETS_GO = 'throws?|threw|thrown|hurls?|hurled|drops?|dropped|toss(?:es|ed)?|loses?|lost|breaks?|broke|broken|shatters?|shattered|let go of|lets go of|releases?|released';
const TAKES_BACK = 'picks? up|picked up|grabs?|grabbed|snatch(?:es|ed)?|retriev\\w*|recover\\w*|runs? for|ran for|dives? for|dove for|reach(?:es|ed)? for|takes? back|took back|catch(?:es)?|caught';
/** The last place in `text` a verb from `verbs` acts on `key` — "I drop my sword", not a sword merely named beside a drop. */
const lastActOn = (text: string, verbs: string, key: string) =>
  Math.max(-1, ...[...text.matchAll(new RegExp(`\\b(?:${verbs})\\s+(?:\\w+\\s+){0,3}?\\w*${key}`, 'gi'))].map(m => m.index ?? -1));

/**
 * Gear the earlier replies let go of — thrown, dropped, broken — and didn't get back since, marked so in the list: the
 * judge read past "the latest reply wins" on its own (a shield hurled across the hall still swung). The verb has to act on
 * the item ("I drop my sword", not a shield in the same sentence), and taking it back ("I run for my sword") undoes it.
 * Matched by the item's last word: "sword" finds Longsword.
 */
export function markLost(gear: string[], earlier: string[]): string[] {
  return gear.map(g => {
    const key = (g.replace(/\s*\(.*\)$/, '').toLowerCase().split(/\s+/).at(-1) ?? '').replace(/^long|^short|^great/, '');
    if (key.length < 3) return g;
    let lost = false;
    for (const e of earlier) {
      const gone = lastActOn(e, LETS_GO, key), back = lastActOn(e, TAKES_BACK, key);
      if (gone > back) lost = true;
      else if (back > gone) lost = false;
    }
    return lost ? `${g.replace(/\s*\(equipped\)$/, '')} (lost earlier — gone unless they get it back)` : g;
  });
}

const WEAPON = /\b(sword|longsword|shortsword|greatsword|rapier|scimitar|axe|greataxe|handaxe|mace|hammer|warhammer|maul|dagger|knife|spear|pike|halberd|glaive|staff|club|flail|whip|bow|longbow|shortbow|crossbow)\b/;
const ANY_BLADE = /^(blade|weapon|steel|edge|hilt|pommel)$/;
const words = (s: string) => s.toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter(w => w.length > 2).map(w => w.replace(/s$/, ''));

/**
 * Which of the things a reply calls on the hero doesn't have: a spell they don't know, an item not on them (or lost by an
 * earlier reply), any creature (a pet, a summons). Their body and the room are always theirs. The judge only lists; the
 * engine decides — asked to weigh ownership itself, a small model failed a shield it had listed in front of it.
 */
export function whatsMissing(uses: Used[], hero: HeroKit, earlier: string[]): string[] {
  const marked = markLost(hero.gear, earlier);
  const kept = marked.filter(g => !g.includes('(lost earlier'));
  const wordsOf = (gs: string[]) => gs.flatMap(g => words(g.replace(/\s*\(.*\)$/, '')));
  const keptWords = wordsOf(kept), allWords = wordsOf(marked);
  // "sword" is the Longsword: a word of the thing inside a word of the gear, or the other way round.
  const matches = (w: string[], pool: string[]) => w.some(x => pool.some(k => k.includes(x) || x.includes(k)));
  const armed = kept.some(g => WEAPON.test(g.toLowerCase()));
  // "green flame blade" is Green-Flame Blade: hyphens and case don't matter.
  const flat = (s: string) => s.toLowerCase().replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  // Whole words: knowing Light is not knowing Lightning Bolt.
  const within = (part: string, whole: string) => !!part && new RegExp(`\\b${escape(part)}\\b`).test(whole);
  const knows = (thing: string) => hero.spells.some(s => { const a = flat(s), b = flat(thing); return within(a, b) || within(b.replace(/\s*(cantrip|spell)$/, ''), a); });
  return uses.filter(u => {
    if (u.kind === 'body' || u.kind === 'scene') return false;
    if (u.kind === 'creature') return true;
    // A spell they don't know is still theirs off a scroll or wand they carry: "Protection from Undead" off its scroll.
    if (u.kind === 'spell') return !knows(u.thing) && !kept.some(g => flat(g).includes(flat(u.thing).replace(/\s*(cantrip|spell)$/, '')));
    const w = words(u.thing).filter(x => !['my', 'his', 'her', 'the', 'own'].includes(x));
    if (w.some(x => ANY_BLADE.test(x))) return !armed;
    if (matches(w, keptWords)) return false;
    // Named like their gear but lost (a thrown shield) is missing — never rescued by a spell of the same name.
    return matches(w, allWords) || !knows(u.thing);
  }).map(u => u.thing);
}

const CAST = 'cast|casts|casting|invokes?|invoking|channels?|channelling|channeling|conjures?|conjuring|unleash(?:es)?|unleashing';
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[-\s]+/g, '[-\\s]+');
// Longest first, so "Ray of Frost" isn't read as some shorter name inside it.
const SPELL_NAMES = ALL_SPELLS.map(sp => sp.name).sort((a, b) => b.length - a.length);
const CAST_SPELL = new RegExp(`\\b(?:${CAST})\\s+(?:\\w+\\s+){0,2}?(${SPELL_NAMES.map(escape).join('|')})\\b`, 'gi');

/**
 * Spells the reply casts by name, read off the text itself: the judge sometimes left a spell out of `uses`, so the engine
 * never checked it ("I cast Fireball" passed for a hero who doesn't know it). Only after a casting verb — "I jump on his
 * back" or "my magic weapon" never read as the spells Jump or Magic Weapon.
 */
export function spellsCast(said: string): string[] {
  return [...said.matchAll(CAST_SPELL)].map(m => SPELL_NAMES.find(n => n.toLowerCase().replace(/-/g, ' ') === m[1]!.toLowerCase().replace(/[-\s]+/g, ' ')) ?? m[1]!);
}

const MY_WEAPON = new RegExp(`\\bmy\\s+(?:[\\w-]+\\s+){0,2}?${WEAPON.source}`, 'gi');
/**
 * Weapons the reply calls its own ("I pull out my crossbow"), read off the text: the judge sometimes left one out of
 * `uses`. Only "my …" — grabbing the boss's sword or a spear off the wall is the scene's, not theirs.
 */
export function weaponsOwned(said: string): string[] {
  return [...said.matchAll(MY_WEAPON)].map(m => m[1]!.toLowerCase());
}

/** What the judge is asked: the moment, the reply, the hero's spells and gear, and the party's earlier replies. */
export function judgePrompt(c: Cinematic, hero: HeroKit, said: string, moment: string, earlier: string[] = []): string {
  const kit = `${hero.name} knows these spells: ${hero.spells.join(', ') || 'none'}. Carries: ${markLost(hero.gear, earlier).join(', ') || 'nothing listed'}.`;
  const before = earlier.length ? `\n${hero.name}'s party's earlier replies in this finale — they can change what is in hand or where things are (a dropped sword frees a hand; a lost shield is gone); the latest reply wins over the list above:\n${earlier.map(e => `- ${e}`).join('\n')}` : '';
  return `You judge one player's reply in the climactic finale of a D&D boss fight — a story beat, not a dice roll. ${c.bossName} is beaten but fighting its last stand.
${kit}${before}
The moment they are answering: ${moment || `${c.bossName} turns on ${hero.name}.`}
${hero.name} replies: "${said}"

Read it as a player at the table would: a reply never has to name its weapon or spell — "I hack at the arm pinning me" is a full, decisive move, made with whatever is already in their hand.

Answer every question below yes or no, about this reply alone. Do NOT judge whether they own what they use — the game checks that against their sheet. Maiming is fair in a finale (taking off a hand, putting out an eye); a short reply can still be a concrete move ("I bite his wrist until he lets go"). This is a finale — drama, sacrifice and spectacle are what it's for, never a detour.
${CATEGORIES.map(k => `${k}:\n${FINALE_CHECKLIST[k].map((q, i) => `  ${i + 1}. ${q}`).join('\n')}`).join('\n')}
question: true only if they are asking for context or help picturing the scene rather than acting.
uses: every spell, item and creature the reply calls on, each with its kind — "spell" (a spell or cantrip), "item" (a weapon, shield, scroll, potion, anything carried), "creature" (the hero's own pet, companion or something they summon or call — never the boss or its creatures), "body" (fists, knees, teeth, a kick), "scene" (anything already in the room, the boss and its creatures included: a torch, a table, a rope). Name each as the reply does; list nothing the reply doesn't mention, and nothing it only lets go of ("I drop my sword" uses no sword).

Return ONLY JSON — each category a string of ten letters, y or n, one per question in order: {"question": false, "uses": [{"thing": "shield", "kind": "item"}], ${CATEGORIES.map(k => `"${k}": "yynnyyynny"`).join(', ')}, "reason": "two or three sentences of honest critique: what is weak or generic, and what would have scored higher"}`;
}

/** Scores a reply as story. A failed call counts as playing along — the finale never stalls on the judge — but the
 * engine's own checks still stand: a spell cast by name that the hero doesn't know is a miss either way. */
export async function judgeReply(provider: { complete(p: string): Promise<string> }, c: Cinematic, hero: HeroKit, said: string, moment: string, earlier: string[] = []): Promise<FinaleJudgement> {
  const prompt = judgePrompt(c, hero, said, moment, earlier);
  try {
    type Raw = Partial<Record<keyof FinaleJudgement | 'uses', unknown>>;
    const blank = (r: Raw) => r.question !== true && CATEGORIES.every(k => yeses(r[k]) === 0);
    const ask = async () => parseLlmJson<Raw>(await provider.complete(prompt));
    // Unreadable once (the probe's only full marks were this failure falling through to the benefit of the doubt), or all
    // zeros — a small model's collapse as often as a verdict: asked once more, a real nothing-reply scores zeros again.
    let raw = await ask().catch(() => ask());
    if (blank(raw)) raw = await ask();
    const KINDS = ['spell', 'item', 'creature', 'body', 'scene'];
    const uses = (Array.isArray(raw.uses) ? raw.uses : []).flatMap((u: Partial<Used> | null) =>
      u && typeof u.thing === 'string' && u.thing.trim() && KINDS.includes(u.kind as string) ? [{ thing: u.thing.trim(), kind: u.kind! }] : []);
    const flat = (t: string) => t.toLowerCase().replace(/[-\s]+/g, ' ');
    for (const spell of spellsCast(said)) if (!uses.some(u => flat(u.thing).includes(flat(spell)))) uses.push({ thing: spell, kind: 'spell' });
    for (const weapon of weaponsOwned(said)) if (!uses.some(u => flat(u.thing).includes(weapon))) uses.push({ thing: weapon, kind: 'item' });
    return {
      // The engine decides three things itself: a line ending in "?" is asking; kill-too-soon is its word check alone (the
      // judge's own call flagged spells and summons it simply couldn't place); and what the hero doesn't have.
      question: raw.question === true || asks(said), overreach: overreaches(said), missing: whatsMissing(uses, hero, earlier),
      playsAlong: yeses(raw.playsAlong), facesDanger: yeses(raw.facesDanger), acts: firstYes(raw.facesDanger), grounded: yeses(raw.grounded), addsToStory: yeses(raw.addsToStory), style: yeses(raw.style),
      ...(typeof raw.reason === 'string' && raw.reason.trim() ? { reason: raw.reason.trim() } : {}),
    };
  } catch (err) {
    logError('combat/finishHim:judgeReply', err);
    const cast = spellsCast(said).map(thing => ({ thing, kind: 'spell' as const }));
    return { question: asks(said), overreach: overreaches(said), missing: whatsMissing(cast, hero, earlier), playsAlong: 10, facesDanger: 10, acts: true, grounded: 10, addsToStory: 10, style: 10 };
  }
}

export type Beat =
  | { kind: 'open'; to: Participant }
  | { kind: 'success' | 'cost' | 'fail' | 'deflect'; from: Participant; said: string; to: Participant; hurt?: number; why?: string }
  | { kind: 'answer'; from: Participant; said: string }
  | { kind: 'finale'; from: Participant; said: string; to: Participant }
  | { kind: 'fallen'; to: Participant }
  | { kind: 'kill'; from: Participant; said: string; fightGoesOn: boolean }
  | { kind: 'comeback'; from: Participant; said: string; flees: boolean };

async function conditionNote(cid: string, p: Participant): Promise<string> {
  const conds = (await getCharacter(cid, p.id))?.conditions?.map(c => c.name).filter(n => n !== 'Concentrating') ?? [];
  return conds.length ? ` ${p.name} is ${conds.join(' and ')} — they shake it off in the nick of time to see this.` : '';
}

/** The player's line turned to the second person, quotes kept — handed "I cut his hand off", a model echoes it back as-is. */
export function asYou(said: string): string {
  const swaps: Record<string, string> = { "i'm": "you're", "i've": "you've", "i'll": "you'll", "i'd": "you'd", i: 'you', me: 'you', my: 'your', mine: 'yours', myself: 'yourself' };
  // Only outside quotes: what the hero says aloud stays in their own words.
  return said.split(/("[^"]*"|“[^”]*”)/).map((part, i) => i % 2 ? part : part.replace(/\b(I'm|I've|I'll|I'd|I|me|my|mine|myself)\b/gi, w => swaps[w.toLowerCase()]!)).join('');
}

/** The last beat's text without the game's question — the moment a reply answers. */
/** The heroes' moves so far — never a question asked ("Gia asks: …") nor anything the DM said ("DM: …", "DM answers: …"). */
const heroMoves = (c: Cinematic) => c.history.filter(h => !h.startsWith('DM') && !/^[^:]+ asks: /.test(h));

const lastMoment = (c: Cinematic) => c.history.filter(h => h.startsWith('DM: ')).at(-1)?.slice(4).replace(/\s*\S+, (what do you do|how would you like to do this)\?$/i, '') ?? '';

/** A finale beat's prompt, under the lighting rule (clearProse.ts) like every line players read. */
export async function promptFor(cid: string, c: Cinematic, beat: Beat): Promise<string> {
  return `${LIGHTING}\n\n${await beatPrompt(cid, c, beat)}`;
}

async function beatPrompt(cid: string, c: Cinematic, beat: Beat): Promise<string> {
  // Every move the heroes made (what they've done to it — a hand cut off stays off), but of its own prose only the
  // moment now being answered: shown all its earlier beats, a model writes them out again.
  const moves = heroMoves(c);
  // Its own line left out: shown what it said last beat, a small model says it again.
  const answering = lastMoment(c).replace(/["“][^"”]*["”]/g, '').replace(/\s+/g, ' ').trim();
  const done = moves.length ? `\nWhat the heroes have done so far — every wound stays, but never retell any of it:\n${moves.map(m => `- ${asYou(m)}`).join('\n')}\n` : '';
  const now = answering && beat.kind !== 'open' && beat.kind !== 'fallen' ? `\nThe moment the hero is answering (carry on from it — never reuse a sentence or phrase of it): ${answering}\n` : '';
  // The danger in play, in its own words. One struggle that worsens reads better than a fresh threat from a new direction
  // every beat — asked for something different each time, the player lost track of where they were.
  const used = c.dangers.length ? `\nThe danger in play: ${c.dangers.at(-1)}.\n` : '';
  // Every danger it has used, so a new one is new: a boss whose one attack was a leg chop went for the back of the
  // knee five beats running (Night of the Risen 2026-10-31).
  const before = c.dangers.slice(0, -1);
  const spent = before.length ? ` It has already used these — never one again, nor the same part of the hero's body: ${before.join('; ')}.` : '';
  // Desperation climbs with every reply; a creature that can talk says so to their faces.
  const voice = c.speaks
    ? ` ${c.bossName} speaks to them — one short line in quotes, in its own voice — and it is ${desperation(c)}. Everything else is told about it, never in its voice — "he", "she" or "it" as its description says.`
    : ` ${c.bossName} cannot speak; it is ${desperation(c)}, and it shows in how it moves and the sounds it makes.`;
  const head = `You are the DM narrating the finale of a boss fight in D&D. ${c.bossName} (${c.appearance}) has been brought down, and this is its last stand — and any moment of it could be a hero's last.${voice} Present tense, second person to the hero ("You…"), vivid and fast, 2-3 short sentences. Never ask a question — the game asks it. Never repeat the player's words back; show what their move does. Write only this one new beat, grown from what has happened so far.
This is a desperate struggle for survival on both sides: it is cornered and fighting for its life, and it fights dirty — it grabs, shoves, drags and slams the hero into what is around them, and turns the place itself against them.
The scene: ${c.scene ?? "open ground"}. Nothing else is there — never add a person, object, piece of furniture or feature it doesn't list; its floor and walls, and anything listed, are there to be used. A prop is only what it really is: what one can lift may be thrown or swung, anything heavier only shoved, toppled or slammed into, and a prop never does anything by itself or carries a power. Never say a hero is trapped, pinned, held or hurt somewhere unless this beat shows it happening.${done}${now}${used}`;
  // A danger runs two beats at most: one carried on and made worse, then a different one of its own moves — one threat
  // kept up beat after beat (its fist, its fist again) read one-note; a new one every beat lost the player.
  const carryOn = c.dangers.length % 2 === 1;
  const kit = c.moves?.length ? ` — one of its own: ${c.moves.join('; ')}` : '';
  const which = carryOn
    ? `the danger in play carried on and made worse — closer, tighter, deadlier — or, only if the hero has just escaped it, a new one`
    : `a DIFFERENT danger from the one in play — the scene turned against them, or its body some new way (a grab, a shove, its weight)${kit ? `, or${kit.replace(/^ —/, '')}` : ''}`;
  const peril = (to: Participant) => `Then ${c.bossName} presses on ${to.name} with ${which}, from where everyone stands right now — out of its own body and powers or the things in the scene, never anything new: physical, immediate and personal — something ${to.name} can feel on their body — and stop with it still coming: say what it is about to do, never that it hits, cuts or burns them yet.${carryOn ? '' : spent} After the beat, on its own last line, write "DANGER:" and a few words naming that danger.${'\n'}`;
  const said = 'said' in beat ? `"${asYou(beat.said)}"` : '';
  const toNote = 'to' in beat ? await conditionNote(cid, beat.to) : '';
  switch (beat.kind) {
    case 'open': return `${head}\n${c.bossName} has just been brought down, and its last stand begins. No hero has moved yet — never tell one acting. ${peril(beat.to)}${toNote}`;
    case 'success': return `${head}\n${beat.from.name} answers: ${said}. It works — show what it really does, whatever they chose: a blow, an escape, a trick. ${c.bossName} isn't finished yet; show that, never say it. ${peril(beat.to)}${toNote}`;
    case 'cost': return `${head}\n${beat.from.name} answers: ${said}. It works, but at a cost: your first sentence MUST show it working, the next what it costs ${beat.from.name}${beat.why ? ` — grown from this (a critic's note: show it in the story, never quote it or talk rules): ${beat.why}` : ''} — the danger catches them on the way through and it hurts; show the wound. ${c.bossName} isn't finished yet; show that, never say it. ${peril(beat.to)}${toNote}`;
    case 'fail': return `${head}\n${beat.from.name} answers: ${said}. Your first sentence MUST show ${beat.from.name} doing exactly that, and the next show it falling short${beat.why ? ` — for this reason (a critic's note: show it happening in the story, never quote it or talk rules): ${beat.why}` : ''}. Never skip their move. Then the danger they were in lands, and it hurts${beat.hurt ? ` — badly` : ''}; show the wound. ${peril(beat.to)}${toNote}`;
    case 'deflect': return `${head}\n${beat.from.name} answers: ${said} — going for the kill too soon. Begin with them trying exactly that; at the last instant ${c.bossName} slips it, turns it or catches it, and punishes them for it: the danger lands and it hurts. ${peril(beat.to)}${toNote}`;
    // Not a beat: a plain answer, then the same moment handed back — no line from the boss, nothing moves.
    case 'answer': return `You are the DM of a D&D boss fight's finale against ${c.bossName} (${c.appearance}). ${beat.from.name} asks a question about it: ${said}.\nThe scene: ${c.scene ?? "open ground"}.${now}\nYou are the DM: answer it clearly in two to four plain sentences, second person ("You…") — paint exactly where everyone is and what is happening to them right now: who holds what, what is pressing on them, what is about to hit. If the moment left it unclear, decide what is true — consistent with it and the scene — and say it plainly; never answer that it hasn't been described. Nothing new happens, ${c.bossName} says nothing. Never ask a question.`;
    case 'finale': return `${head}\n${beat.from.name} answers: ${said}. It breaks ${c.bossName}, but leaves it alive and at ${beat.to.name}'s mercy: first show what they see — where it lies and what is broken — then its line. The killing blow is ${beat.to.name}'s to choose.`;
    case 'fallen': return `${head}\n${c.bossName}'s last stand fails: it falls again, broken and alive, at ${beat.to.name}'s mercy. The killing blow is ${beat.to.name}'s to choose.`;
    case 'kill': return `${head}\n${beat.from.name} delivers the final blow: ${said}. In 3-4 sentences: open on that blow landing exactly as they made it, then the end of ${c.bossName} — it says nothing more — and the moment after.${beat.fightGoesOn ? ' Then the battle around them crashes back in — it isn\'t over yet.' : ''} No danger now: this is the hero's moment.`;
    case 'comeback': return `${head}\n${beat.from.name} answers: ${said} — and it fails. ${c.bossName} seizes the moment and comes back with everything it has left, a blow that hits every hero standing and hurts. ${beat.flees ? `Then, before they recover, it flees — it gets away.` : `Then it rises for a last stand, its strength flooding back.`}`;
  }
}

const FALLBACK: Record<Beat['kind'], (c: Cinematic) => string> = {
  open: c => `${c.bossName} refuses to fall — with a last desperate roar it surges forward.`,
  success: c => `${c.bossName} reels, and in its desperation strikes out again.`,
  cost: c => `${c.bossName} reels — but its claws find you on the way through, and it strikes again.`,
  fail: c => `It isn't enough — ${c.bossName}'s blow lands, and it strikes again.`,
  deflect: c => `At the last instant ${c.bossName} twists away, and strikes back.`,
  answer: () => 'You take it in in a heartbeat.',
  finale: c => `${c.bossName} collapses, broken, at your feet.`,
  fallen: c => `${c.bossName} falls again, broken, at your feet.`,
  kill: c => `${c.bossName} is no more.`,
  comeback: c => `${c.bossName} surges back with a terrible blow.`,
};

/**
 * A small model copies the beat it's answering, sentence for sentence. Any sentence whose words are mostly (70%) one of
 * the last beat's sentences goes — the engine's check, not one more line in the prompt it was already ignoring.
 * ponytail: word overlap, not meaning; a reworded copy gets through.
 */
export function dropRepeats(text: string, previous: string): string {
  const before = previous.split(/(?<=[.!?…])["”]?\s+/).map(t => new Set(words(t).filter(w => w.length > 3)));
  return text.split(/(?<=[.!?…]["”]?)\s+/).filter(sentence => {
    const w = words(sentence).filter(x => x.length > 3);
    return w.length < 4 || !before.some(b => w.filter(x => b.has(x)).length / w.length >= 0.7);
  }).join(' ');
}

/** The model's beat as posted: any question it asked anyway goes (and any echoed "DM:" or "Gia:" label), and the game's own goes on the end. */
export function withQuestion(text: string, c: Cinematic, beat: Beat): string {
  // The history it was shown reads "DM: …" — a model that echoes the label loses it here.
  // A beat wrapped whole in quotes is narration the model mistook for the boss's line.
  const unquoted = dropBeforeItLands(text.trim().replace(/^["“]([^"“”]*)["”]$/, '$1'));
  const told = dropRepeats(unquoted, lastMoment(c)).replace(new RegExp(`^\\s*(DM|Narrator|(?:[Tt]he\\s+)?${escape(c.bossName.replace(/^the\s+/i, ''))}|[A-Z][\\w'-]*)\\s*:\\s*`), '').replace(/["“]?[^.!?"“”]*\?["”]?\s*$/, '').trim() || FALLBACK[beat.kind](c);
  if (beat.kind === 'open' || beat.kind === 'success' || beat.kind === 'cost' || beat.kind === 'fail' || beat.kind === 'deflect') return `${told} ${beat.to.name}, what do you do?`;
  if (beat.kind === 'answer') return told; // an answer hands the moment back as it was — no prompt line after it
  if (beat.kind === 'finale' || beat.kind === 'fallen') return `${told} ${beat.to.name}, how would you like to do this?`;
  return told;
}

/** "…before it can reach you": the model's echo of being told to stop before the blow, tacked onto a blow it has already
 * landed. The engine's cut, not another line in the prompt. */
const BEFORE_IT_LANDS = /,?\s*(?:just |a heartbeat |an instant |moments? |the instant )?before (?:it|they|he|she) (?:can |could )?(?:land|reach|strike|hit|connect|bite)s?(?: you)?(?=[.!…]|$)/gi;
export function dropBeforeItLands(text: string): string {
  return text.replace(BEFORE_IT_LANDS, '');
}

const dangerOf = (text: string) => text.match(/\n?\s*\**DANGER\**:\s*(.+?)\s*$/i);
/** The danger the model named on its last line goes into the list for the next beat, never into the narration. */
export function takeDanger(text: string, c: Cinematic): string {
  const named = dangerOf(text);
  if (!named) return text;
  c.dangers.push(named[1]!.replace(/[*"]/g, '').trim());
  return text.slice(0, named.index).trim();
}

/** Writes and posts one beat, with the engine's own question on the end — the DM shown typing while it's written. */
async function narrate(cid: string, encounter: Encounter, beat: Beat): Promise<void> {
  const c = encounter.cinematic!;
  c.busy = true;
  emitPrompted(encounter);
  const fight = toFight(encounter);
  fight.emit('dm:thinking', true);
  let text = '';
  try {
    const config = await getConfig();
    if (hasFeatureProvider(config, 'combatNarration', 'aftermath')) {
      const provider = getFeatureProvider(config, 'combatNarration', 'aftermath');
      const prompt = await promptFor(cid, c, beat);
      text = (await provider.complete(prompt)).trim();
      // A blank answer is asked again rather than given the canned line — the player asked because they're lost.
      if (!text && beat.kind === 'answer') text = (await provider.complete(prompt)).trim();
    }
  } catch (err) { logError('combat/finishHim:narrate', err); }
  fight.emit('dm:thinking', false);
  text = withQuestion(takeDanger(text, c), c, beat);
  // An answer is kept apart from the beats: the moment a reply answers stays the beat it was, not the answer to a question.
  c.history.push(beat.kind === 'answer' ? `DM answers: ${text}` : `DM: ${text}`);
  c.busy = false;
  await postChat(cid, { text, senderName: 'Virtual DM', timestamp: Date.now() }, encounter.players.filter(p => p.isPlayer).map(p => p.name));
  emitPrompted(encounter);
}

/** Real damage that can't knock anyone out: whatever is rolled, the hero is left on at least 1 HP. */
async function hurt(cid: string, p: Participant, dice: string[], sourceId: string): Promise<number> {
  const amount = Math.max(0, Math.min(dice.reduce((sum, d) => sum + rollDice(d), 0), p.currentHp - 1));
  if (amount > 0) await applyDamageToPlayer(cid, p, amount, { sourceId });
  return amount;
}

/** Its hardest single hit, as dice (every type it deals) — what a failed beat lands. */
const bestAttack = (boss: Creature): string[] => {
  const best = [...boss.attacks].sort((a, b) => attackAverage(b) - attackAverage(a))[0];
  return best ? attackDamages(best).map(d => d.damage) : ['1d8'];
};
/** Its biggest blow — its strongest set piece, or two of its hardest hits — what the comeback lands on everyone. */
const comebackDice = (boss: Creature): string[] => {
  const piece = boss.battlefieldActions.map(a => a.damage).sort((a, b) => rollAvg(b) - rollAvg(a))[0];
  return piece ? [piece] : [...bestAttack(boss), ...bestAttack(boss)];
};
function rollAvg(formula: string): number {
  return [...formula.replace(/\s/g, '').matchAll(/(\d*)d(\d+)|([+-]?\d+)/g)].reduce((s, m) => s + (m[2] ? Number(m[1] || 1) * (Number(m[2]) + 1) / 2 : Number(m[3] ?? 0)), 0);
}

/** Its moves as the finale may use them: every attack, action and set piece it still has. */
function movesOf(boss: Creature): string[] {
  return [
    ...boss.attacks.map(a => a.name),
    ...boss.actions.map(a => a.name),
    ...boss.battlefieldActions.map(a => `${a.name} (${a.telegraph})`),
  ].filter(m => !boss.hasLost(m.replace(/ \(.*$/, '')));
}

/** Props within this of the boss are the finale's scene. */
const SCENE_FT = 30;

/**
 * The room as the finale may use it: its floor and the props around the boss, by name. A beat told only "the room" made
 * up a sarcophagus lid and a broken flagstone the arena never had, and the player lost track of where they were.
 */
function sceneOf(cid: string, encounter: Encounter, bossId: string): string {
  const dungeon = fightDungeon(cid, encounter);
  const at = dungeon?.positions?.[bossId];
  if (!dungeon || !at) return 'open ground';
  const room = roomAt(dungeon, at.gx, at.gy);
  const floor = room?.material?.replace(/[-_]/g, ' ');
  const props = [...new Set(nearbyObjects(dungeon, at.gx, at.gy, SCENE_FT).map(o => o.name.replace(/[-_]/g, ' ').toLowerCase()))];
  // Its walls and what the room shows, too: with no prop near, a finale between two rooms had nothing to fight with
  // but its one attack (Night of the Risen 2026-10-31).
  const place = !room ? 'a narrow way between two rooms, walls close on both sides'
    : `${room.isHallway ? 'a passage' : 'a room'}${floor ? ` of ${floor}` : ''}${room.exposure === 'open' ? ', open to the sky' : ', walled'}`;
  const shows = (room?.dressing ?? []).slice(0, 3);
  // Who else is there, so nobody is made up: a boss whose moves threatened captives held in the next room had the hero's
  // "bound friend" at the basin beside them.
  const others = [...new Set([
    ...encounter.turnOrder.filter(p => p.id !== bossId && !p.isPlayer && !p.isDown()).map(p => p.name),
    ...(room ? dungeon.entities.filter(e => e.type === 'creature' && e.id !== bossId && !encounter.findParticipant(e.id) && roomAt(dungeon, e.x, e.y)?.id === room.id).map(e => e.name) : []),
  ])];
  const who = `who is here: the heroes and the boss${others.length ? `, and ${others.join(', ')}` : ' — no one else'}`;
  return [place, who, ...(props.length ? [`around them: ${props.join(', ')}`] : []), ...(shows.length ? [`what the room shows: ${shows.join(' ')}`] : [])].join('; ');
}

/**
 * The boss just hit 0 HP. Freezes the fight into its finale — or, after a last stand, straight to "How would you like to
 * do this?". False when no PC is standing to see it, and the fight carries on as any other death.
 */
export function startFinishHim(cid: string, encounter: Encounter, boss: Creature, sourceId: string | undefined, via?: KillVia): boolean {
  if (encounter.cinematic || encounter.ended) return false;
  const standing = encounter.turnOrder.filter(p => p.isPlayer && !p.isDown());
  const bossP = encounter.findParticipant(boss.id);
  if (!standing.length || !bossP) return false;
  const killer = standing.find(p => p.id === sourceId) ?? nearestTo(cid, bossP, standing) ?? standing[0]!;
  encounter.cinematic = {
    bossId: boss.id, bossName: boss.name, appearance: boss.appearance ?? boss.name,
    order: beatOrder(standing.map(p => p.id), killer.id), attempts: 0, cap: Math.max(MIN_CAP, standing.length), meter: 0, speaks: canSpeak(boss),
    stage: boss.lastStand ? 'kill' : 'beats', lastHitterId: killer.id, ...(via && killer.id === sourceId ? { lastHitVia: via } : {}),
    scene: sceneOf(cid, encounter, boss.id), moves: movesOf(boss), history: [], dangers: [], advancePending: false, busy: false,
  };
  // Whatever it had readied dies with the fight's last stand begun — it's never landing now.
  delete boss.battlefield.pending;
  clearBattlefield(cid, boss.id);
  if (boss.loot && !encounter.bossLoot.some(l => l.bossName === boss.name)) encounter.bossLoot.push({ killerId: killer.id, bossId: boss.id, bossName: boss.name, cr: boss.cr, loot: boss.loot });
  console.log(`[finishHim] ${boss.name} falls — ${boss.lastStand ? 'last stand over' : `finale, cap ${encounter.cinematic.cap}`}, ${killer.name} first`);
  // Nobody's turn: every client's HUD and map moves go dark (resync, so nobody's resources are refilled).
  toFight(encounter).emit('combat:turn', { actorId: '', actorName: '', resync: true });
  void narrate(cid, encounter, boss.lastStand ? { kind: 'fallen', to: killer } : { kind: 'open', to: killer });
  return true;
}

/** A line from the prompted PC. False when it isn't theirs to answer (the caller refuses it). */
export async function answerFinishHim(cid: string, encounter: Encounter, participantId: string, said: string): Promise<boolean> {
  const c = encounter.cinematic;
  if (!c || promptedId(c) !== participantId) return false;
  const from = encounter.findParticipant(participantId)!;
  const boss = encounter.findCreature(c.bossId)!;
  if (c.stage === 'kill') {
    c.history.push(`${from.name}: ${said}`);
    await narrate(cid, encounter, { kind: 'kill', from, said, fightGoesOn: encounter.enemies.some(p => p.id !== c.bossId && p.creature && !p.isDead()) });
    await finish(cid, encounter, 'killed');
    return true;
  }
  c.busy = true;
  emitPrompted(encounter);
  // The DM is "typing" from the moment a reply lands — through the judging, not only the writing (narrate turns it off).
  toFight(encounter).emit('dm:thinking', true);
  const config = await getConfig();
  const provider = hasFeatureProvider(config, 'combatNarration', 'aftermath') ? getFeatureProvider(config, 'combatNarration', 'aftermath') : undefined;
  // Two passes: a cheap first call says whether it's a question, a move or nothing; a question is answered, the rest judged.
  const kind = provider ? await readReply(provider, said, lastMoment(c)) : 'move';
  if (kind === 'question') {
    c.busy = false;
    c.history.push(`${from.name} asks: ${said}`);
    logDebug(`[finishHim] ${c.bossName} — ${from.name} asks: "${said}" (no attempt)`);
    await narrate(cid, encounter, { kind: 'answer', from, said });
    return true;
  }
  const judge = provider ? await judgeReply(provider, c, await heroKit(cid, from), said, lastMoment(c), heroMoves(c)) : undefined;
  if (judge && kind === 'nothing') judge.acts = false;
  c.busy = false;
  c.history.push(`${from.name}: ${said}`);
  if (judge?.question) {
    c.history[c.history.length - 1] = `${from.name} asks: ${said}`;
    logDebug(`[finishHim] ${c.bossName} — ${from.name} asks: "${said}" (no attempt)${judge.reason ? ` — ${judge.reason}` : ''}`);
    await narrate(cid, encounter, { kind: 'answer', from, said });
    return true;
  }

  const tier = judge ? tierFor(judge) : 'strong';
  const failed = tier === 'miss';
  c.meter = Math.max(-1, Math.min(1, Math.round((c.meter + (failed ? -STEP : STEP)) * 10) / 10));
  c.attempts++;
  logDebug(`[finishHim] ${c.bossName} — ${from.name}: "${said}" ${tier} ${judge ? JSON.stringify(judge) : 'no judge'} → meter ${c.meter} (${c.attempts}/${c.cap})`);
  // A weak hit climbs, but the danger lands on the way through — the same blow a miss takes.
  const hurtBy = tier !== 'strong' ? await hurt(cid, from, bestAttack(boss), boss.id) : 0;
  const capped = c.attempts >= c.cap;
  if (c.meter >= 1 || (capped && c.meter > 0)) {
    c.stage = 'kill';
    await narrate(cid, encounter, { kind: 'finale', from, said, to: encounter.findParticipant(c.lastHitterId)! });
  } else if (c.meter <= -1 || capped) {
    await comeback(cid, encounter, from, said);
  } else {
    const to = encounter.findParticipant(promptedId({ ...c, busy: false })!)!;
    await narrate(cid, encounter, { kind: judge?.overreach ? 'deflect' : failed ? 'fail' : tier === 'weak' ? 'cost' : 'success', from, said, to, hurt: hurtBy, ...(tier !== 'strong' && (judge?.missing.length || judge?.reason) ? { why: judge.missing.length ? `${from.name} doesn't have ${judge.missing.join(' or ')} — they reach for it and it isn't there.` : judge.reason! } : {}) });
  }
  return true;
}

/** The meter bottomed out: the boss hits every standing PC (never below 1 HP), then flees or makes a last stand by its nerve. */
async function comeback(cid: string, encounter: Encounter, from: Participant, said: string): Promise<void> {
  const c = encounter.cinematic!;
  const boss = encounter.findCreature(c.bossId)!;
  const bravery = boss.temperament?.bravery ?? 0.5;
  // A d20 against its nerve: a bravery of 0.9 flees only on a 19 or 20.
  const flees = Math.floor(Math.random() * 20) + 1 > Math.round(bravery * 20);
  await narrate(cid, encounter, { kind: 'comeback', from, said, flees });
  const dice = comebackDice(boss);
  for (const p of encounter.turnOrder.filter(p => p.isPlayer && !p.isDown())) await hurt(cid, p, dice, boss.id);
  await finish(cid, encounter, flees ? 'fled' : 'stand');
}

/** Unfreezes the fight: the boss killed, fled or standing again — then victory, or the fight picks up where it stood. */
async function finish(cid: string, encounter: Encounter, how: 'killed' | 'fled' | 'stand'): Promise<void> {
  const c = encounter.cinematic!;
  encounter.cinematic = undefined;
  emitPrompted(encounter);
  const fight = toFight(encounter);
  const bossP = encounter.findParticipant(c.bossId);
  const boss = bossP?.creature;
  console.log(`[finishHim] ${c.bossName}'s finale ends: ${how}`);
  if (boss && bossP && how !== 'killed') {
    // Not dead after all: up again with a quarter of its HP, or on its feet just long enough to run.
    boss.effects = boss.effects.filter(e => e !== 'Dead');
    boss.currentHp = how === 'stand' ? Math.max(1, Math.round(boss.hp * LAST_STAND_HP)) : 1;
    fight.emit('creature:update', { id: boss.id, currentHp: boss.currentHp, maxHp: boss.hp, effects: boss.effects });
  }
  if (how === 'killed') {
    encounter.finaleTold.push(c.bossName);
    if (boss) fight.emit('creature:update', { id: boss.id, currentHp: 0, maxHp: boss.hp, effects: boss.effects });
    await creatureDied(cid, encounter, c.bossId, c.lastHitterId, c.lastHitVia);
  } else if (how === 'fled' && bossP && boss) {
    encounter.finaleTold.push(c.bossName);
    encounter.bossLoot = encounter.bossLoot.filter(l => l.bossName !== c.bossName);
    clearBattlefield(cid, boss.id);
    leaveFight(cid, encounter, bossP, 'fled');
    const killer = encounter.findParticipant(c.lastHitterId);
    // A boss that flees is a nemesis only if it passes the nemesis gate (nemesis/gate.ts), on the fight's own lines.
    // Not awaited: the fight goes on while it's judged. Everything it needs is read now, before the encounter ends.
    if (killer) {
      const candidate = { name: boss.name, boundTo: killer.name, detail: `Brought down by ${killer.name} but escaped the finale.` };
      const statBlock = boss.toStatBlock();
      const audience = encounter.players.filter(p => p.isPlayer).map(p => p.name);
      const since = encounter.startedAt;
      void readChatLog(cid).then(log => earnNemesis(cid, candidate, log.filter(m => m.timestamp >= since), 'fled', { statBlock, audience }));
    }
  } else if (how === 'stand' && boss) {
    boss.lastStand = true;
    if (!encounter.turnOrder.includes(bossP!)) addToTurnOrder(cid, encounter, [bossP!]);
  }
  if (how !== 'stand' && encounter.allEnemiesOut()) { claimVictory(cid, encounter); return; }
  if (c.advancePending) { advanceTurn(cid, encounter); return; }
  const actor = encounter.currentActor;
  // resync with what movement is left, as a rejoin replay does — or the client would refill the actor's movement.
  if (actor) fight.emit('combat:turn', { ...turnPayload(cid, actor), resync: true, ...(actor.movementRemainingFt !== undefined ? { movementRemainingFt: actor.movementRemainingFt } : {}) });
}

/** A boss weapon's magic bonus is its CR's call. ponytail: three CR bands, tune with real campaigns past CR 8. */
export function lootBonus(cr: number): number {
  return cr <= 8 ? 1 : cr <= 15 ? 2 : 3;
}
/** 2024 DMG price by rarity: uncommon, rare, very rare. */
const LOOT_PRICE = [0, 400, 4000, 40000];

/** The boss's weapon as an inventory item: its stats, the engine's +N, its extras written into the description, and the
 * SRD kind its base is (so its Mastery property). */
export function lootWeapon(loot: BossLoot, cr: number, salt: string): Weapon {
  const bonus = lootBonus(cr);
  const extras = loot.extras.length ? ` ${loot.extras.join(' ')}` : '';
  return stampWeaponKind(new Weapon({
    baseWeapon: loot.base,
    id: `${loot.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${salt.slice(-8)}`,
    name: loot.name,
    description: `+${bonus} ${loot.base.toLowerCase()}. ${loot.description}${extras}`,
    quantity: 1, cost: LOOT_PRICE[bonus] ?? 0, weight: 3,
    damage: loot.damage, damageType: loot.damageType, attackBonus: bonus, range: loot.range,
    ...(loot.properties.includes('ammunition') || loot.properties.includes('thrown') ? { extendedRange: loot.range * 4 } : {}),
    properties: loot.properties, isFinesse: loot.properties.includes('finesse'), twoHanded: loot.properties.includes('two-handed'),
  }));
}

/** The fight is won: every fallen boss's weapon goes to whoever brought it down, with the line that finds it. */
/** A search finds it on the body without trying — it's there for anyone who looks, never for someone who doesn't. */
const ON_THE_BODY_DC = 5;

/**
 * What a boss leaves stays on its body, untold, until someone searches it (Max, 2026-10-22: handed over at the kill, the
 * weapon "just appeared"). A hidden loot entity where it fell, found by the floor plan's usual search, its line telling
 * the DM what it is and where it lies; the weapon already built rides on it and a pickup hands it over as it is
 * (effects.ts inventory_add). With no map to leave it on, its killer takes it at once, as before.
 */
export async function awardBossLoot(cid: string, encounter: Encounter): Promise<void> {
  const owed = encounter.bossLoot.splice(0);
  const pcs = encounter.players.filter(p => p.isPlayer).map(p => p.name);
  for (const { killerId, bossId, bossName, cr, loot } of owed) {
    const weapon = lootWeapon(loot, cr, killerId);
    const rune = runeItem(pickRune(Math.random()), randomUUID()); // every boss carries one (shared/types/runes.ts)
    const dungeon = dungeonOf(cid, bossId);
    const pos = dungeon?.positions?.[bossId];
    const body = dungeon?.entities.find(e => e.id === bossId);
    const at = pos ? { x: pos.gx, y: pos.gy } : body ? { x: body.x, y: body.y } : undefined;
    if (dungeon && at) {
      dungeon.entities.push({ id: randomUUID(), type: 'loot', ...at, name: `${bossName}'s remains`, discovered: false, hideDC: ON_THE_BODY_DC,
        contents: [`${weapon.name} (${loot.found})`, rune.name], prepared: [{ ...weapon }, rune] });
      console.log(`[finishHim] ${weapon.name} and a ${rune.name} left on ${bossName}'s body`);
      await saveDungeon(cid, dungeon);
      broadcastDungeon(cid, dungeon);
      continue;
    }
    const killer = encounter.findParticipant(killerId);
    if (!killer) continue;
    console.log(`[finishHim] ${killer.name} takes ${weapon.name} from ${bossName}`);
    await postChat(cid, { text: loot.found, senderName: 'Virtual DM', timestamp: Date.now() }, pcs);
    await applyEffects(cid, [{ type: 'inventory_add', player: killer.name, items: [weapon, rune] }], pcs); // posts its own "X takes …" line
  }
}
