import type { BattlefieldAction, BodyPartSpec, BossBuild, BossLoot, BossWeakness, Character, EnemyAction, EnemyStatBlock, ExtraDamage, Moveset, PartyMeasure, Setback } from 'shared';
import { BODY_PLANS, PICKABLE_ROLES, ROOM_AIR_KINDS, SETBACK_LIGHTS, anatomyOf, bodyPlanFor, DAMAGE_TYPES, fitAttacks, fitDice, wardCut } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { focused, parseLlmJson } from '../utils/llmJson.ts';
import { logError, logDebug } from '../logger.ts';
import { effectiveCr } from 'shared';
import { budgetFor, theirDamage, type BossNumbers } from './bossBudget.ts';
import { readCommands } from '@/combat/setbackCommands.ts';
import { PARTS_RULE, bossParts } from './parts.ts';
import { ROLE_TEMPLATES } from '../combat/ai/roleTemplates.ts';
import { getTextStore } from '../storage/index.ts';

/**
 * What makes a boss more than a big stat block, once its numbers are settled: its own attacks, the parts that carry its
 * signature abilities (combat/bodyParts.ts), its telegraphed set pieces (combat/battlefield.ts), its turns in the fight
 * (combat/setback.ts), the weapon its killer takes (combat/finishHim.ts), its weakness and the clues to it. Each is its
 * own small call with one job — one call doing all of it skimmed past whole sections on a small model, and more reasoning
 * only made it drop more. Everything comes back through the engine's sanitizers and `settle`; a failed call leaves its
 * piece out.
 */

const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
const BF_SHAPES = ['cone', 'line', 'sphere', 'emanation'] as const;
const BF_CONDITIONS = ['Prone', 'Frightened', 'Restrained', 'Blinded', 'Poisoned'] as const;
const DICE = /^\d+d\d+([+-]\d+)?$/;
const text = (v: unknown): string | undefined => typeof v === 'string' && v.trim() ? v.trim() : undefined;
/** The dice at the front of "2d6 + 3 necrotic" — the type, a model's habit, is its own field. A bare "d6" is one d6. */
const dice = (v: unknown): string => typeof v === 'string' ? (v.toLowerCase().replace(/^\s*d(\d)/, '1d$1').match(/^\s*(\d+d\d+(?:\s*[+-]\s*\d+)?)/)?.[1] ?? '').replace(/\s/g, '') : '';
/** "3d6+2" → its average roll. */
const avgDice = (f: string): number => [...f.matchAll(/(\d*)d(\d+)|([+-]?\d+)/g)].reduce((t, m) => t + (m[2] ? Number(m[1] || 1) * (Number(m[2]) + 1) / 2 : Number(m[3] ?? 0)), 0);
/** "DEX", "dex" or "Dexterity" — a save ability however it was written. */
const ability = (v: unknown) => typeof v === 'string' ? ABILITIES.find(a => a === v.trim().toLowerCase().slice(0, 3)) : undefined;
const clampFt = (ft: unknown, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round((typeof ft === 'number' && Number.isFinite(ft) ? ft : lo) / 5) * 5));

/** One battlefield action as the engine can run it, or undefined if anything it needs is missing. */
export function battlefieldAction(raw: unknown): BattlefieldAction | undefined {
  const a = raw as Partial<Record<keyof BattlefieldAction, unknown>> | null;
  // Its tellings: a list (the first is the telegraph), or the one telegraph a model wrote — or its list under that name.
  const tellings = [a?.telegraphs, a?.telegraph].flatMap(v => (Array.isArray(v) ? v : [])).flatMap(t => text(t) ?? []);
  const name = text(a?.name), telegraph = text(a?.telegraph) ?? tellings[0];
  const shape = BF_SHAPES.find(s => s === a?.shape);
  const save = ability(a?.save);
  const damage = dice(a?.damage);
  if (!a || !name || !telegraph || !shape || !save || !DICE.test(damage)) return undefined;
  const condition = BF_CONDITIONS.find(c => c === a.condition);
  return {
    name, telegraph, ...(tellings.filter(t => t !== telegraph).length ? { telegraphs: tellings.filter(t => t !== telegraph).slice(0, 4) } : {}), shape, sizeFt: clampFt(a.sizeFt, 10, 60), damage, damageType: text(a.damageType) ?? 'Force',
    save, dc: Math.max(10, Math.min(22, Math.round(typeof a.dc === 'number' ? a.dc : 13))), halfOnSave: a.halfOnSave !== false,
    ...(condition ? { condition } : {}),
    ...(typeof a.moveFt === 'number' && a.moveFt > 0 ? { moveFt: clampFt(a.moveFt, 5, 60) } : {}),
  };
}


const WEAPON_PROPERTIES = ['finesse', 'light', 'heavy', 'reach', 'thrown', 'two-handed', 'versatile', 'ammunition', 'loading', 'martial', 'simple'];
const WEAPON_DAMAGE = /^[12]d(4|6|8|10|12)$/;

/** Its weapon as the engine can build it — real weapon dice and damage type, a sane range — or undefined. */
export function bossLoot(raw: unknown): BossLoot | undefined {
  const l = raw as Partial<Record<keyof BossLoot, unknown>> | null;
  const name = text(l?.name), base = text(l?.base), description = text(l?.description), found = text(l?.found);
  const damage = dice(l?.damage);
  const damageType = ['slashing', 'piercing', 'bludgeoning'].find(t => t === (typeof l?.damageType === 'string' ? l.damageType.toLowerCase() : ''));
  if (!l || !name || !base || !description || !found || !damageType || !WEAPON_DAMAGE.test(damage)) return undefined;
  const properties = (Array.isArray(l.properties) ? l.properties : []).flatMap(p => typeof p === 'string' && WEAPON_PROPERTIES.includes(p.toLowerCase()) ? [p.toLowerCase()] : []);
  const ranged = properties.includes('ammunition') || properties.includes('thrown');
  const range = ranged ? clampFt(l.range, 20, 150) : properties.includes('reach') ? 10 : 5;
  const extras = (Array.isArray(l.extras) ? l.extras : []).flatMap(e => text(e) ? [text(e)!] : []).slice(0, 3);
  return { name, base, damage, damageType, range, properties: [...new Set(properties)], description, extras, found };
}

/** A move's name is what it does in the fight, not something said: a debuff named as the boss's threat ("…and Your
 * Friend Drowns") read as a captive in the room, and the finale wrote one in. */
const MOVE_NAME = `"name": "2-4 words naming what it does with its body, weapon or power, as one would call a move ('Hamstring Slash', 'Choking Ash') — never a line it says, a threat, or anyone or anything not in the fight"`;
const SPOKEN = /\b(?:you|your|yours|i|me|my|we|us|our)\b|[!?"“”]/i;
/** A name the engine keeps: a short call of the move, never speech. */
export const moveName = (name: string | undefined) => name && name.split(/\s+/).length <= 5 && !SPOKEN.test(name) ? name : undefined;

/** One action as the engine can run it (combat/ai/executor.ts) — aoe, debuff or buff with what each needs — or undefined. */
export function enemyAction(raw: unknown, i: number, phase: number): EnemyAction | undefined {
  const a = raw as Partial<Record<string, unknown>> | null;
  const name = moveName(text(a?.name));
  if (!a || !name) return undefined;
  const id = `phase${phase}-${i}`;
  const range = clampFt(a.range, 5, 120);
  const save = ability(a.saveAbility);
  const dc = typeof a.saveDC === 'number' ? Math.max(10, Math.min(22, Math.round(a.saveDC))) : undefined;
  const rounds = Math.max(1, Math.min(10, Math.round(typeof a.durationRounds === 'number' ? a.durationRounds : 2)));
  const recharge = a.recharge === 5 || a.recharge === 6 ? { recharge: a.recharge } : {};
  const damage = dice(a.damage);
  switch (a.kind) {
    case 'aoe': return DICE.test(damage) ? { id, kind: 'aoe', name, range, radius: clampFt(a.radius, 5, 30), damage, ...(text(a.damageType) ? { damageType: text(a.damageType)! } : {}), ...(save ? { saveAbility: save } : {}), ...(dc ? { saveDC: dc } : {}), ...recharge } : undefined;
    case 'debuff': return { id, kind: 'debuff', name, range, durationRounds: rounds, ...(save ? { saveAbility: save } : {}), ...(dc ? { saveDC: dc } : {}), ...(typeof a.rollPenaltyDie === 'number' ? { rollPenaltyDie: Math.max(4, Math.min(8, a.rollPenaltyDie)) } : {}), ...(typeof a.acPenalty === 'number' ? { acPenalty: Math.max(1, Math.min(4, a.acPenalty)) } : {}), ...recharge };
    case 'buff': return { id, kind: 'buff', name, range, durationRounds: rounds, ...(typeof a.rollBonusDie === 'number' ? { rollBonusDie: Math.max(4, Math.min(8, a.rollBonusDie)) } : {}), ...(typeof a.acBonus === 'number' ? { acBonus: Math.max(1, Math.min(4, a.acBonus)) } : {}), ...recharge };
    default: return undefined;
  }
}

/** A phase's way of fighting: one or two real roles (never Boss) and the actions it fights with then. */
export function moveset(raw: unknown, phase: number): Moveset | undefined {
  const m = raw as { roles?: unknown; actions?: unknown } | null;
  const roles = [...new Set((Array.isArray(m?.roles) ? m.roles : []).flatMap(r => PICKABLE_ROLES.filter(p => p === r)))].slice(0, 2);
  if (!roles.length) return undefined;
  const actions = (Array.isArray(m!.actions) ? m!.actions : []).map((a, i) => enemyAction(a, i, phase)).filter((a): a is EnemyAction => !!a).slice(0, 3);
  return { roles, actions };
}

const WEAK_CONDITIONS = ['Frightened', 'Blinded', 'Prone', 'Restrained', 'Charmed', 'Poisoned'] as const;

/** Its weakness as the engine runs it (a damage type it takes double from, a condition it saves against at Disadvantage,
 * one of its own parts that breaks at half HP), or undefined. */
export function bossWeakness(raw: unknown, partNames: string[]): BossWeakness | undefined {
  const w = raw as Partial<Record<string, unknown>> | null;
  const lore = text(w?.lore);
  if (!w || !lore) return undefined;
  const pick = <T extends string>(list: readonly T[], v: unknown) => list.find(x => x.toLowerCase() === (typeof v === 'string' ? v.toLowerCase() : ''));
  switch (w.kind) {
    case 'vulnerability': { const damageType = pick(DAMAGE_TYPES, w.damageType); return damageType ? { kind: 'vulnerability', damageType, lore } : undefined; }
    case 'condition': { const condition = pick(WEAK_CONDITIONS, w.condition); return condition ? { kind: 'condition', condition, lore } : undefined; }
    case 'part': { const part = pick(partNames, w.part); return part ? { kind: 'part', part, lore } : undefined; }
    default: return undefined;
  }
}

/** A clue to the boss, hidden in one of the dungeon's other rooms — found by searching there. */
export interface BossClue { room: string; text: string; hideDC: number }

export function bossClues(raw: unknown, rooms: string[]): BossClue[] {
  return (Array.isArray(raw) ? raw : []).flatMap((c: Partial<Record<keyof BossClue, unknown>> | null) => {
    const room = rooms.find(r => r.toLowerCase() === (typeof c?.room === 'string' ? c.room.toLowerCase().trim() : ''));
    const clue = text(c?.text);
    return room && clue ? [{ room, text: clue, hideDC: Math.max(10, Math.min(15, Math.round(typeof c!.hideDC === 'number' ? c!.hideDC : 12))) }] : [];
  }).slice(0, 3);
}

/** What the attack prompts say of a second damage type: the dice are its share of the hit, which the engine sizes. */
export const EXTRA_DAMAGE = 'An attack may also have "extra": [{"damage": dice, "damageType"}], a second, different kind of damage on the same hit, only where what the creature is or fights with plainly gives it one - most attacks have none.';
/** The one other damage type a model may give an attack, or undefined: real dice and a real type, not its own again. */
function secondType(raw: unknown, own: string | undefined): ExtraDamage | undefined {
  const e = (Array.isArray(raw) ? raw[0] : raw) as Partial<Record<string, unknown>> | null | undefined;
  const damage = dice(e?.damage), type = text(e?.damageType)?.toLowerCase();
  const damageType = DAMAGE_TYPES.find(t => t.toLowerCase() === type);
  return DICE.test(damage) && damageType && type !== own?.toLowerCase() ? { damage, damageType } : undefined;
}

/** Its own signature attacks as the engine runs them: a name, a to-hit bonus, real dice. */
export function bossAttacks(raw: unknown): EnemyStatBlock['attacks'] {
  return (Array.isArray(raw) ? raw : []).flatMap((a: Partial<Record<string, unknown>> | null) => {
    const name = moveName(text(a?.name));
    const damage = dice(a?.damage);
    const bonus = typeof a!.bonus === 'number' ? a!.bonus : typeof a!.bonus === 'string' ? parseInt(a!.bonus, 10) : NaN;
    if (!name || !DICE.test(damage) || !Number.isFinite(bonus)) return [];
    const range = typeof a!.range === 'number' && a!.range > 5 ? { range: clampFt(a!.range, 10, 150) } : {};
    const extra = secondType(a!.extra, text(a!.damageType));
    return [{ name, bonus: Math.max(0, Math.min(15, Math.round(bonus))), damage, ...(text(a!.damageType) ? { damageType: text(a!.damageType)! } : {}), ...(extra ? { extra: [extra] } : {}), ...range }];
  }).slice(0, 3);
}

/**
 * The engine's last word on the kit — no model: a buff or debuff that came without its effect gets a d4. An action that
 * does nothing is never picked, so it would sit dead. Damage is the model's, written against the CR's numbers (crSpace).
 */
export function settle(boss: EnemyStatBlock): EnemyStatBlock {
  const effect = (a: EnemyAction): EnemyAction =>
    a.kind === 'debuff' && !a.rollPenaltyDie && !a.acPenalty ? { ...a, rollPenaltyDie: 4 }
      : a.kind === 'buff' && !a.rollBonusDie && !a.acBonus ? { ...a, rollBonusDie: 4 } : a;
  return {
    ...boss,
    ...(boss.actions ? { actions: boss.actions.map(effect) } : {}),
    ...(boss.movesets ? { movesets: boss.movesets.map(m => ({ ...m, actions: m.actions.map(effect) })) } : {}),
  };
}

// crSpace and effectiveCr are shared (shared/src/rules/threat.ts, bossThreat.ts), so the browser prices bosses live.
export { crSpace, effectiveCr } from 'shared';

/** Damage a die averages, for a model writing dice to a number. */
const DIE_AVERAGES = 'a die averages half its size plus a half: d4 2.5, d6 3.5, d8 4.5, d10 5.5, d12 6.5';
/** What it was bought, told plainly — the numbers are the engine's; the model only writes dice to them. */
const numbersLine = (n: BossNumbers) => `Its numbers are already set: ${n.hp} HP, AC ${n.ac}, +${n.hit} to hit, save DC ${n.dc}. It makes ${n.attacks} attack${n.attacks === 1 ? '' : 's'} a turn, each dealing about ${Math.round(n.round / n.attacks)} damage on average (${DIE_AVERAGES}) — write dice that average that.`;

/** What an Intelligence score means — so it's picked for what the creature is, not copied. */
const INT_KEY = 'Intelligence: 1-2 runs on instinct (beasts, oozes); 3-5 mindless or barely thinking (a walking corpse, an animated thing); 6-9 dim but cunning in a fight (a skeleton, an ogre); 10-11 an ordinary person; 12-15 clever, a schemer; 16-19 brilliant (a court wizard); 20+ a genius (an archmage, an ancient dragon). Pick what it IS.';

/** What every focused call is told about the boss: who it is, as the lore step wrote it, and its body. */
function about(boss: EnemyStatBlock, lore: string): string {
  return `You are designing one part of the climactic boss of a D&D 2024 (5.5e) dungeon — this call does ONE job, below, and only that.

Boss: ${boss.name} — ${boss.creatureType}, ${boss.size}, CR ${boss.cr}, ${boss.hp} HP, AC ${boss.ac}. ${sizeLine(boss.size)}
Looks like: ${boss.appearance}
Who it is:
${lore}
${boss.behaviour ? `How it fights:\n${boss.behaviour}\n` : ''}`;
}

const abilityList = (boss: EnemyStatBlock) => [...boss.attacks.map(a => `${a.name} (attack, ${a.damage})`), ...(boss.actions ?? []).map(a => `${a.name} (${a.kind}${a.kind === 'aoe' ? `, ${a.damage}` : ''})`), ...(boss.battlefieldActions ?? []).map(a => `${a.name} (set piece, ${a.shape})`)].join(', ');

/** How a set piece's telling reads, here and when it's re-dressed for the room it's fought in (combat/battlefield.ts):
 * the wind-up, never the result — told it "snapped up to snare the party", players read the move as already landed. */
export const TELL_RULE = 'Each telling shows only the boss beginning the move — what its own body does as it winds up, and where it is aimed. Nothing has happened to anyone yet: no one is hit, caught, snared, pulled or moved.';
/** Where it will be fought isn't known when it's written — one place's mud and pools read as invented in another. */
export const BODY_ONLY = 'Where it will fight is not known yet: use only its own body and what it carries — never the ground, water, walls, plants or anything around it.';

/** What a size means on the table — so lore and looks fit the space it really takes on the map. */
const sizeLine = (size: string | undefined) => `It is ${size ?? 'Medium'} (Tiny: cat-sized; Small: child-sized; Medium: human-sized; Large: a horse or ogre, filling a 10-ft square; Huge: a giant or elephant, 15 ft; Gargantuan: 20 ft or more) — everything about it fits that size.`;

/** "Hydra" back for a boss with no name of its own reads "you slash Hydra's neck": a short name its own prose writes in
 * lower case ("the hydra's heads") is a plain noun, and gets its "the". A given name never shows up lower case. */
export function theIfNoun(short: string, prose: string): string {
  if (/^the\s/i.test(short)) return short;
  const last = short.split(/\s+/).at(-1)!;
  return new RegExp(`\\b${last.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`).test(prose) ? `the ${short}` : short;
}

const lorePrompt = (boss: EnemyStatBlock, story: string) => `You are writing the lore of the climactic boss of a D&D 2024 (5.5e) dungeon, for the designers who will build its fight.

Boss: ${boss.name} — ${boss.creatureType}, ${boss.size}, CR ${boss.cr}. ${sizeLine(boss.size)}
Looks like: ${boss.appearance}
${story ? `The story it belongs to:\n${story}\n` : ''}
In 120-200 words of plain prose: who it is, what it wants, what it has done, how it fights and what it fears, and the place it lairs in. Build only from the story above — name people, places and things only from it, invent no other proper nouns. Concrete and specific: its habits, its signature cruelty, what it carries. Return ONLY the prose.`;

const appearancePrompt = (boss: EnemyStatBlock, lore: string) => `${about(boss, lore)}
Your job: what it looks like, for its portrait and for the DM describing it — 2-3 sentences of the physical only: its build and size, its colouring and skin, what it wears and carries, how it holds itself, and one telling detail drawn from who it is above. Keep it non-graphic: no blood, gore, open wounds or exposed bone or organs — show menace through build, posture, colour and dress.
Also its "shortName": what the DM calls it mid-fight, line after line, in 1-3 words — its own given name alone if it has one (no title or epithet), else "the" and the plain word for what it is, taken from its name.
Return ONLY JSON: {"appearance": "...", "shortName": "..."}`;

const statsPrompt = (boss: EnemyStatBlock, lore: string, n: BossNumbers, notResist: string[]) => `${about(boss, lore)}
Your job: its OWN signature attacks${n.actions ? ' and actions' : ''}, and its ability scores — made from who it is above, never generic ("Slam", "Strike", "Claw" alone) and never borrowed from another creature.
${numbersLine(n)}
${n.resistances ? `It may resist ${n.resistances === 1 ? 'one damage type' : `up to ${n.resistances} damage types`} that fit it${notResist.length ? ` — never ${notResist.join(' or ')}` : ''}.` : 'It resists nothing.'}
${EXTRA_DAMAGE}
${INT_KEY}
Return ONLY JSON: {"speed": feet, "stats": {"str", "dex", "con", "int", "wis", "cha"}, ${n.resistances ? '"damageResistances": [types], ' : ''}"damageVulnerabilities": [types, optional — never one of its own attacks' types], "attacks": [1-3 of {${MOVE_NAME}, "damage": dice, "damageType", "range": feet, only for a ranged attack}]${n.actions ? `, "actions": [exactly ${n.actions} of {${MOVE_NAME}, "kind": aoe|debuff|buff, "range": feet, and for aoe "radius", "damage": dice averaging about ${Math.round(n.actionDamage)}, "damageType", "saveAbility"; for debuff "durationRounds", "saveAbility", and "rollPenaltyDie" (4-8) or "acPenalty" (1-4); for buff "durationRounds", and "rollBonusDie" (4-8) or "acBonus" (1-4)}]` : ''}}`;

/** More actions of its own, for a party that bought more than it has (fillBoss). */
const actionsPrompt = (boss: EnemyStatBlock, lore: string, count: number, n: BossNumbers) => `${about(boss, lore)}Its own attacks and actions: ${abilityList(boss)}.

Your job: ${count === 1 ? '1 more action' : `${count} more actions`} of its own — new ones, never its attacks or actions above again, made from who it is above.
Return ONLY JSON: {"actions": [exactly ${count} of {${MOVE_NAME}, "kind": aoe|debuff|buff, "range": feet, and for aoe "radius", "damage": dice averaging about ${Math.round(n.actionDamage)}, "damageType", "saveAbility"; for debuff "durationRounds", "saveAbility", and "rollPenaltyDie" (4-8) or "acPenalty" (1-4); for buff "durationRounds", and "rollBonusDie" (4-8) or "acBonus" (1-4)}]}`;

const partsPrompt = (boss: EnemyStatBlock, lore: string) => `${about(boss, lore)}
Your job: its body. ${PARTS_RULE}
Return ONLY JSON: {"bodyPlan": "...", "extraParts": [...]}`;

const battlefieldPrompt = (boss: EnemyStatBlock, lore: string, n: BossNumbers) => `${about(boss, lore)}Its own attacks and actions: ${abilityList(boss)}.

Your job: ${n.setPieces === 1 ? '1 telegraphed set piece, its most dangerous move — a new one, never its attacks or actions above again.' : `${n.setPieces} telegraphed set pieces, its most dangerous moves — new ones, never its attacks or actions above again — each a different shape.`} It readies one at the end of its turn — the party sees it coming and the area is marked on the map — and it lands at the start of its next turn on whoever is still in it, unless they stop it. Grow them from who it is above.
Each {"name", "telegraphs": 4 different tellings of what the party sees it begin — the same tell (the same thing coming, aimed the same way), each in its own words and images, one or two vivid present-tense sentences, never mechanics ("The dragon rears up thirty feet, the cracks in its throat scales glowing like a forge") — ${TELL_RULE} ${BODY_ONLY} "shape": cone|line|sphere|emanation (cone or line from it, a sphere centred anywhere within 90 ft, an emanation around it), "sizeFt": 10-60, "damage": dice averaging about ${Math.round(n.setPieceDamage)} (${DIE_AVERAGES}), "damageType", "save": ${ABILITIES.join('|')}, "halfOnSave": true unless the save avoids it entirely, "condition": ${BF_CONDITIONS.join('|')} on a failed save — give at least one set piece a condition, "moveFt": feet it moves into position first, when it fits (it takes to the air, it vaults to higher ground)}.
Return ONLY JSON: {"battlefieldActions": [...]}`;

/** Its lair actions (combat/legendary.ts): what its room itself does at the top of each round while it fights there —
 * built only from the room as listed, landing at once. */
const lairPrompt = (boss: EnemyStatBlock, lore: string, room: string, n: BossNumbers) => `${about(boss, lore)}
It fights in its lair — exactly this, and nothing else in it: ${room}

Your job: ${n.lairActions === 1 ? '1 lair action' : `${n.lairActions} lair actions, each different`} — at the top of each round its lair itself acts on the party: something in the room above, or the room's own stone, air and floor, moves against them because ${boss.name} is here. Use only what the room lists; invent nothing in it. It lands at once, on whoever is in it — a nudge, not its big move.
Each {"name", "telegraphs": 4 different tellings of what the party sees the room do, each one or two vivid present-tense sentences, never mechanics, "shape": cone|line|sphere|emanation, "sizeFt": 10-30, "damage": dice averaging about ${Math.round(n.lairDamage)} (${DIE_AVERAGES}), "damageType", "save": ${ABILITIES.join('|')}, "halfOnSave": true unless the save avoids it entirely, "condition": ${BF_CONDITIONS.join('|')} on a failed save — optional}.
Return ONLY JSON: {"lairActions": [...]}`;

const movesetsPrompt = (boss: EnemyStatBlock, lore: string, count: number, n: BossNumbers, from = 0) => `${about(boss, lore)}Its own attacks and actions: ${abilityList(boss)}.

Your job: how it fights after each of its ${from ? `next ${count} turn${count === 1 ? '' : 's'} in the fight (it already has ${from}, before these)` : `${count} turn${count === 1 ? '' : 's'} in the fight`} as its HP falls, in order.
"movesets": exactly ${count}, one for each turn, in order — what it ADDS from then on. It keeps everything it had; each phase gives it new, more dangerous tricks on top: a brute, once wounded, might start hurling bolts from its mist; a caster driven to fury might start tearing in with its claws too. Each {"roles": 1-2 of ${PICKABLE_ROLES.join('|')} whose tactics it adds (Artillery casts; Brute strikes hard; Cavalry picks off the isolated; Ranged shoots; Commander rallies its side), "actions": 1-3 new actions, each {${MOVE_NAME}, "kind": aoe|debuff|buff, "range": feet, and for aoe "radius", "damage": dice averaging about ${Math.round(n.actionDamage)}, "damageType", "saveAbility"; for debuff "durationRounds", "saveAbility", and "rollPenaltyDie" (4-8) or "acPenalty" (1-4); for buff "durationRounds", and "rollBonusDie" (4-8) or "acBonus" (1-4); optional "recharge": 5}}. An aoe or debuff an Artillery phase casts needs range 30+.
Return ONLY JSON: {"movesets": [...]}`;

/** The kinds of fighter a boss can be built from for its setbacks — every role with an archetype (not Commander,
 * Civilian or Boss). */
export const SETBACK_ROLES = PICKABLE_ROLES.filter(r => ROLE_TEMPLATES[r].setbackArchetype);
export type SetbackRole = (typeof SETBACK_ROLES)[number];

/** What the fight can change, in plain words — so a concept is one its commands can build. */
const SETBACK_CAN = `Build them only from what the game can change in a fight — any mix of these, now, for a few rounds, or every time something happens (when it hits, when it is hit, at the start of its turn, at the start of each hero's turn):
- it attacks more times a turn, gains armour, resists damage types, moves faster, attacks with advantage, or its weapons turn silver and magical
- it acts more often, between the heroes' turns (a legendary action)
- it heals, or gains temporary hit points
- its hits deal extra damage of a type; whoever hits it takes damage back
- the heroes must make a saving throw or take damage, perhaps knocked prone, restrained, blinded, poisoned, frightened, slowed or soaked wet (wet: fire hurts them less, cold freezes them, lightning hurts them more)
- creatures join the fight
- its room changes: the light goes dark, dim or bright, takes on a colour, or the air fills with fog, smoke, embers or drifting motes
- magic fails around it: no spell can be cast near it, into that space or out of it
It never moves the heroes, never teleports, never kills or raises anyone outright.`;

/** The setback concept call (Planning VDM): which kinds of fighter it is, then each turn's name, line and idea — told
 * what the fight can change but shown no setback, so there is nothing to copy (a lone example made every boss's phase
 * two the same green mist). */
export const setbackConceptPrompt = (boss: EnemyStatBlock, lore: string, count: number, kinds: readonly SetbackRole[] = SETBACK_ROLES) => `${about(boss, lore)}Its own attacks and actions: ${abilityList(boss)}.
${boss.setbacks?.length ? `Its turning points so far, in order: ${boss.setbacks.map(b => `${b.name} (${b.idea})`).join('; ')}. Yours come after these — new ones, each worse.\n` : ''}
You design its ${count === 1 ? 'turning point' : `${count} turning points`} in the fight — its "setback${count === 1 ? '' : 's'}": the moment${count === 1 ? '' : 's'} it is badly hurt and the fight changes.
First, which kinds of fighter it is — the 2 or 3 of these most true to who it is above, whatever sounds strongest:
${kinds.map(r => `- ${r}: ${ROLE_TEMPLATES[r].setbackArchetype}`).join('\n')}
Then invent ${count === 1 ? 'ONE setback' : `${count} setbacks, each worse than the last and each different`} that only this creature would have — grown from who it is above, and from how its kinds of fighter combine. Each changes how the rest of the fight plays: what it now does differently, and what the party must now deal with. Be specific and physical.
${SETBACK_CAN}
Name each after something of its own named above — a thing it carries, does, keeps or is — never a bare word of power. The line is what it would say or do, in its own voice, about its own things; what the party sees and hears: ${BODY_ONLY}
Answer in plain lines, nothing else:
Kinds: the 2 or 3 kinds, comma-separated
${Array.from({ length: count }, (_, i) => `Setback ${i + 1}
Name: a two-to-four word name
Line: what it says or does as the fight turns, in character, one or two sentences, no game terms
Idea: what changes in the fight from now on, in plain words, one or two sentences`).join('\n')}`;

/** The concept call's answer: its kinds of fighter and each setback's name, line and idea — or undefined if short. */
export function readSetbackConcepts(reply: string, count: number): { templates: SetbackRole[]; concepts: Pick<Setback, 'name' | 'line' | 'idea'>[] } | undefined {
  const field = (label: string, from: string) => from.match(new RegExp(`^\\W*${label}\\W*:\\s*(.+)$`, 'im'))?.[1]?.replace(/\*+/g, '').trim();
  const templates = [...new Set((field('Kinds', reply) ?? '').split(/[,;/]|\band\b/).map(k => SETBACK_ROLES.find(r => r.toLowerCase() === k.replace(/\(.*$/, '').trim().toLowerCase())).filter((r): r is SetbackRole => !!r))].slice(0, 3);
  const blocks = reply.split(/^\W*Setback\s*\d+\W*$/im).slice(1);
  const concepts = blocks.map(b => ({ name: field('Name', b)?.replace(/^["“'‘]|["”'’]$/g, ''), line: field('Line', b), idea: field('Idea', b) }))
    .filter((c): c is Pick<Setback, 'name' | 'line' | 'idea'> => !!(c.name && c.line && c.idea)).slice(0, count);
  return templates.length && concepts.length === count ? { templates, concepts } : undefined;
}

/** A bare word of power in a name, or the "Feel the…" opener — what 20b reached for when it had nothing of the creature's
 * own to say (a third to a half of names, 50-boss pool, 2026-10-22). */
const GENERIC_NAME = /\b(surge|fury|furious|resurgence|resolve|wrath|rage|rampage|reckoning|vengeance|rebirth|frenzy|frenzied|unleashed|unbound|awakening)\b/i;
const GENERIC_LINE = /^\W*feel (the|my)\b/i;
/** What a concept said generically, for the note that sends it back — empty when it's its own. */
export function genericIn(concepts: Pick<Setback, 'name' | 'line'>[]): string[] {
  return concepts.flatMap(c => [...(GENERIC_NAME.test(c.name) ? [`the name "${c.name}" is a bare word of power`] : []), ...(GENERIC_LINE.test(c.line) ? [`the line "${c.line}" opens with "Feel"`] : [])]);
}

/** The commands call: one setback's concept as the engine's commands. Numbers are the game's, so it isn't asked for any. */
export const setbackCommandsPrompt = (boss: EnemyStatBlock, c: Pick<Setback, 'name' | 'line' | 'idea'>) => `Turn this D&D boss setback into the game's commands.
The boss: ${boss.name}, CR ${boss.cr} ${boss.creatureType ?? ''}. Its own attacks: ${boss.attacks.map(a => `${a.name} (${a.damageType ?? 'untyped'})`).join(', ')}.
The setback — ${c.name}: ${c.line}
What changes: ${c.idea}

Each command is {"when": ..., "effect": {...}, "duration": {"rounds": N}}. Go through the idea sentence by sentence: every change it names that the game can do below gets a command — leave none out, and add nothing it doesn't say.
"when" — when the effect happens:
- "now" — once, the moment the fight turns; it then lasts for its duration, or the rest of the fight without one
- "on_hit" — every time the boss hits someone
- "on_hit_taken" — every time someone hits the boss
- "start_of_turn" — at the start of each of the boss's turns
- "party_turn" — at the start of each hero's own turn
With a trigger, the effect happens each time it fires, for the rest of the fight. Give a duration only when the idea says the change itself ends after some rounds — never to say how long each firing lasts.
One command per change: "two allies appear" is one spawn, not two.
"effect" — any of these, together if the idea needs them:
- on the boss: "multiattack_count" (attacks a turn), "ac_add", "resistance_add" (a list of damage types), "speed_add" (feet), "advantage": true (on its attacks), "silvered": true (its weapons count as silver and magical), "legendary": true (it acts again between the heroes' turns), "antimagic": true (no spell can be cast within 10 feet of it), "heal", "tmp_hp", "bonus_damage": {"type": damage type} (on its hits), "retaliate": {"type": damage type} (on whoever hits it)
- on the heroes: "save": {"ability": "str|dex|con|int|wis|cha", "damage_type": type, "condition": one of prone, restrained, blinded, poisoned, frightened, slowed, wet — optional}
- creatures arrive: "spawn": {"kind": "${SETBACK_ROLES.join('|')}"}
- on the room: "light": "${SETBACK_LIGHTS.join('|')}", "tint": "#rrggbb" (the colour its light turns), "air": {"kind": "${ROOM_AIR_KINDS.join('|')}" (fog is any mist, smoke or steam), "color": "#rrggbb" — optional}
Damage types: ${DAMAGE_TYPES.join(', ')}. Numbers are the game's — never write any.
Return ONLY a JSON array of commands.`;

/** A kind of fighter's own setback, for when composing one fails: the boss's name in its line, its own damage type for "$own". */
export function fallbackSetback(role: SetbackRole, boss: EnemyStatBlock): Setback {
  const f = structuredClone(ROLE_TEMPLATES[role].setbackFallback!);
  const own = boss.attacks.map(a => a.damageType).find(t => DAMAGE_TYPES.includes(t ?? '')) ?? 'Force';
  for (const c of f.commands) if (c.effect.save?.damageType === '$own') c.effect.save.damageType = own;
  return { ...f, line: f.line.replace('{name}', boss.name) };
}

/**
 * Its setbacks, composed (Planning VDM, streamed): the concept call picks its kinds of fighter and invents each turn,
 * then one commands call per setback turns its idea into commands (combat/setbackCommands.ts readCommands mends the
 * slips). A concept that can't be read falls back to its first kind's own setbacks; a setback whose commands can't be
 * built falls back to one of its kinds' — never a boss without its turns.
 */
export async function composeSetbacks(boss: EnemyStatBlock, lore: string, count: number, adapter: StoryProviderAdapter, onToken: (t: string) => void): Promise<{ templates: SetbackRole[]; setbacks: Setback[] }> {
  let read: ReturnType<typeof readSetbackConcepts>, note = '';
  for (let tries = 0; tries < 3; tries++) {
    // The kinds in a fresh order each call: listed the same way every time, the first two were picked for nearly every boss.
    const kinds = [...SETBACK_ROLES].sort(() => Math.random() - 0.5);
    const got = readSetbackConcepts(await adapter.stream(setbackConceptPrompt(boss, lore, count, kinds) + note, onToken).catch(() => ''), count);
    if (!got) { logDebug(`[bossKit] setback concepts unusable (try ${tries + 1})`); continue; }
    read = got;
    const generic = genericIn(got.concepts);
    if (!generic.length) break;
    // Generic is sent back with why; after three tries the last is kept — a plain name beats no setback.
    logDebug(`[bossKit] setback concepts generic (try ${tries + 1}): ${generic.join('; ')}`);
    note = `\n\nYour last answer was too generic: ${generic.join('; ')}. Answer again, naming each after something of its own and giving it its own words.`;
  }
  if (!read) {
    const templates = ['Brute' as const];
    return { templates, setbacks: Array.from({ length: count }, () => fallbackSetback('Brute', boss)) };
  }
  const { templates, concepts } = read;
  const setbacks = await Promise.all(concepts.map(async (c, i) => {
    const commands = await setbackCommandsFor(boss, c, i, adapter, onToken);
    return commands ? { ...c, commands } : fallbackSetback(templates[i % templates.length]!, boss);
  }));
  return { templates, setbacks };
}

/** One setback's concept as the engine's commands (combat/setbackCommands.ts readCommands mends the slips), or null. */
export const setbackCommandsFor = (boss: EnemyStatBlock, c: Pick<Setback, 'name' | 'line' | 'idea'>, i: number, adapter: StoryProviderAdapter, onToken: (t: string) => void) =>
  focused(`setback commands ${i + 1}`, adapter, onToken, setbackCommandsPrompt(boss, c), raw => {
    const got = readCommands(raw);
    return got.length ? got : 'it needs a JSON array of commands, each with a "when" from the list and an "effect" using the listed keys.';
  });

const lootPrompt = (boss: EnemyStatBlock, lore: string) => `${about(boss, lore)}
Your job: the weapon its killer takes from it — its own, made from what it is and did ("Beneath the troll king's collapsed bulk lies his cleaver, notched with every bridge-toll he ever took").
{"name": its own name, "base": the real weapon it is (Rapier, Greataxe, Longbow…), "damage": that weapon's real dice (1d8), "damageType": slashing|piercing|bludgeoning, "range": feet for a ranged or thrown weapon, "properties": its real properties from ${WEAPON_PROPERTIES.join('|')}, "description": one or two sentences of what it looks and feels like, "extras": 1-2 short magical properties in rules-like words, drawn from what THIS boss was and did — its own powers turned to the wielder's use (a frost giant's axe might "deal an extra 1d6 cold damage on a hit"; a hag's knife might let you "cast Disguise Self once per day") — never these examples, "found": one or two sentences read aloud when the party finds it after the fight}.
Return ONLY JSON: {"loot": {...}}`;

const weaknessPrompt = (boss: EnemyStatBlock, lore: string, partNames: string[]) => `${about(boss, lore)}Its parts: ${partNames.join(', ') || 'none — just a body'}.

Your job: the one thing that turns this fight — what a party who paid attention can exploit, grown from who it is above. One of {"kind": "vulnerability", "damageType": ${DAMAGE_TYPES.join('|')}} (it takes double damage from it), {"kind": "condition", "condition": ${WEAK_CONDITIONS.join('|')}} (it can barely resist it), or {"kind": "part", "part": one of its parts by name} (that part breaks easily — best when it carries its greatest strength). And "lore": the plain truth of it in one sentence ("The griffin panics at thunder").
Return ONLY JSON: {"weakness": {"kind": "...", "damageType" or "condition" or "part": "...", "lore": "..."}}`;

/** How it fights, in prose (Max, 2026-10-23): written with its concept, before any move — every later call is told it
 * (about), so its attacks, set pieces, setbacks and movesets are made from one idea of it. */
const behaviourPrompt = (boss: EnemyStatBlock, lore: string) => `${about(boss, lore)}${boss.weakness ? `Its weakness: ${boss.weakness.lore}\n` : ''}
Your job: how it fights, for the designers who will write its moves and the DM who will run it — 80-150 words of plain prose: how it thinks in a fight and what it wants from one, how it opens, who it goes for first, the moves it is known for (what its body or its power does — never numbers or game terms), how it changes when it is badly hurt, and when it would flee or bargain. Grow it from who it is above; name nothing new.
Return ONLY the prose.`;

const cluesPrompt = (boss: EnemyStatBlock, lore: string, weakness: BossWeakness | undefined, rooms: string[]) => `${about(boss, lore)}${boss.attacks.length ? `Its own attacks and moves: ${abilityList(boss)}.\n` : ''}${boss.setbacks?.length ? `How the fight turns when it is badly hurt: ${boss.setbacks.map(s => `${s.name} — ${s.idea}`).join('; ')}.\n` : ''}${weakness ? `Its weakness: ${weakness.lore}\n` : ''}
Your job: 2-3 things the party can find BEFORE the fight that hint at its weakness, its strengths or how it fights, without stating them — a story they can read ("Bodies nailed to the cliff, chests laid open by something like an executioner's axe, only larger" tells of a huge axe, so aim for the arm that holds it; "Claw marks gouged down from the ceiling" tells it strikes from above). Each {"room": one of: ${rooms.join(' | ')}, "text": what a careful search finds there, "hideDC": 10-15}.
Return ONLY JSON: {"clues": [...]}`;

const holdsPrompt = (boss: EnemyStatBlock, partNames: string[], abilities: string[]) => `A D&D boss, ${boss.name} (${boss.appearance}), has these body parts: ${partNames.join(', ')}.
And these abilities: ${abilities.join(', ')}.
Which part carries which ability? Breaking a part in the fight takes away what it holds. An arm carries what it wields or strikes with, a head what it breathes, bites or gazes, a leg only a kick, stomp or leap, a wing or tail what it beats or lashes with. Spells, auras, summonings and anything its whole body does come from no one part — leave those out. Most abilities belong to no part; only give one that plainly comes from it.
Return ONLY JSON: {"holds": {"part name": ["ability", ...]}}`;

/** Every focused call's file, by name — what's left in the boss's folder to read back. */
export type KitFiles = Record<string, string>;

/** Writes each call's answer into `folder` (text store) as it lands, so a half-built boss can be read back. */
function keeper(folder: string | undefined) {
  return async (name: string, content: unknown) => {
    const body = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
    if (folder) await getTextStore().put(`${folder}/${name}`, body).catch(err => logError('dungeon/bossKit:keep', err));
  };
}

/**
 * The boss before any number (Max, 2026-10-23): its lore, its look and short name, its body, its weakness (which may be
 * a part, so after the body) and how it fights, in prose (behaviour) — what writeBossBuild's moves are made from. Each
 * call's file lands in `folder`; a failed call leaves its piece out. Streams.
 */
export async function writeBossConcept(boss: EnemyStatBlock, story: string, adapter: StoryProviderAdapter, onToken: (t: string) => void = () => {}, folder?: string): Promise<EnemyStatBlock> {
  const keep = keeper(folder);
  try {
    const lore = (await adapter.stream(lorePrompt(boss, story), onToken).catch(() => '')).trim() || story || boss.appearance || boss.name;
    await keep('lore.md', lore);

    // Wrapped: a bare string back from a check reads as what was wrong with the answer.
    const look = await focused('appearance', adapter, onToken, appearancePrompt(boss, lore), raw => {
      const appearance = text((raw as { appearance?: unknown })?.appearance);
      // Optional: no short name, or one as long as the name, and combat lines use the full name as before.
      const short = text((raw as { shortName?: unknown })?.shortName)?.replace(/[."]+$/, '');
      const shortName = short && short.split(/\s+/).length <= 3 && short.toLowerCase() !== boss.name.toLowerCase() ? theIfNoun(short, `${appearance} ${lore}`) : undefined;
      return appearance ? { appearance, ...(shortName ? { shortName } : {}) } : 'it needs "appearance": 2-3 sentences.';
    });
    if (look) await keep('appearance.json', look);
    const seen: EnemyStatBlock = { ...boss, ...(look ?? {}) };

    const body = await focused('parts', adapter, onToken, partsPrompt(seen, lore), raw => {
      const r = raw as { bodyPlan?: unknown; extraParts?: unknown };
      const bodyPlan = BODY_PLANS.find(p => p === r?.bodyPlan);
      return bodyPlan ? { bodyPlan, extraParts: bossParts(r.extraParts, [], anatomyOf(bodyPlan).map(p => p.name)) } : `"bodyPlan" must be one of ${BODY_PLANS.join(', ')}.`;
    });
    if (body) await keep('parts.json', body);
    const shaped: EnemyStatBlock = { ...seen, ...(body ? { bodyPlan: body.bodyPlan, ...(body.extraParts.length ? { parts: body.extraParts } : {}) } : {}) };

    const partNames = [...anatomyOf(bodyPlanFor(shaped)).map(p => p.name), ...(body?.extraParts ?? []).map(p => p.name)];
    const weakness = (await focused('weakness', adapter, onToken, weaknessPrompt(shaped, lore, partNames), raw => {
      // Its lore written beside the weakness rather than inside it is still its lore.
      const r = raw as { weakness?: Record<string, unknown>; lore?: unknown } | null;
      return bossWeakness(r?.weakness ? { lore: r.lore, ...r.weakness } : r, partNames) ?? `"weakness" needs "kind" (vulnerability, condition or part), what that kind names, and "lore", all inside it.`;
    })) ?? undefined;
    if (weakness) await keep('weakness.json', weakness);
    const weak: EnemyStatBlock = { ...shaped, ...(weakness ? { weakness } : {}) };

    const behaviour = (await adapter.stream(behaviourPrompt(weak, lore), onToken).catch(() => '')).trim();
    if (behaviour) await keep('behaviour.md', behaviour);
    logDebug(`[bossKit] ${boss.name} concept: ${body?.bodyPlan ?? 'no body'}${weakness ? `, weak: ${weakness.kind}` : ''}${behaviour ? ', behaviour' : ''}`);
    return { ...weak, lore, kitStage: 'concept', ...(behaviour ? { behaviour } : {}) };
  } catch (err) {
    logError('dungeon/bossKit:writeBossConcept', err);
    return { ...boss, kitStage: 'concept' };
  }
}

/** Its clues for the dungeon's other rooms, written from all it is — its moves and turns too, once built. */
export async function writeBossClues(boss: EnemyStatBlock, rooms: string[], adapter: StoryProviderAdapter, onToken: (t: string) => void = () => {}, folder?: string): Promise<BossClue[]> {
  if (!rooms.length) return [];
  const clues = await focused('clues', adapter, onToken, cluesPrompt(boss, boss.lore ?? boss.appearance ?? boss.name, boss.weakness, rooms), raw => {
    const c = bossClues((raw as { clues?: unknown })?.clues, rooms);
    return c.length ? c : `it needs 2-3 clues, each in one of these rooms: ${rooms.join(', ')}.`;
  });
  if (clues?.length) await keeper(folder)('clues.json', clues);
  return clues ?? [];
}

// A model's dice refitted to the number it was bought (fitDice), and a whole attack's (fitAttacks): shared rules/attackDamage.ts.
export { fitDice } from 'shared';

/** `fitDice` for one blow of `type`: what the party's wards cut off it (bossBudget measureParty) is added back, so the
 * damage it bought still lands — wards are paid for like AC. */
const fitBlow = (dice: string, target: number, type: string | undefined, n: BossNumbers): string =>
  fitDice(dice, target + wardCut(n.wards, type));

/** Its attacks at what it bought: its to-hit, and dice averaging its share of the round. */
const boughtAttacks = (attacks: EnemyStatBlock['attacks'], n: BossNumbers): EnemyStatBlock['attacks'] => fitAttacks(attacks, n, true);
/** An action at what it bought: an area's dice to its action damage, a save at its DC. */
const fitAction = (a: EnemyAction, n: BossNumbers): EnemyAction =>
  ({ ...a, ...(a.kind === 'aoe' && a.damage ? { damage: fitBlow(a.damage, n.actionDamage, a.damageType, n) } : {}), ...(a.kind !== 'buff' ? { saveDC: n.dc } : {}) }) as EnemyAction;

/** How many of each piece it still needs written. */
export interface BossMissing { actions: number; setPieces: number; setbacks: number; lairActions: number }
const NONE: BossMissing = { actions: 0, setPieces: 0, setbacks: 0, lairActions: 0 };

/**
 * The pieces the model writes, `want` of each, new beside what `armed` already has — set pieces, setbacks with their
 * movesets, lair actions (only with its `room`) and actions, their dice fitted to what was bought (`n`). Its build asks
 * for everything; a milestone's fill for what a stronger party bought that was never written. A failed call leaves its
 * piece out.
 */
export async function writePieces(armed: EnemyStatBlock, lore: string, n: BossNumbers, want: BossMissing, adapter: StoryProviderAdapter, onToken: (t: string) => void, room?: string) {
  const own = new Set([...armed.attacks, ...(armed.actions ?? []), ...(armed.battlefieldActions ?? [])].map(a => a.name.toLowerCase()));
  const hadActions = armed.actions?.length ?? 0;
  const hadTurns = armed.setbacks?.length ?? 0;
  const [pieces, turns, lair, actions] = await Promise.all([
    want.setPieces ? focused('set pieces', adapter, onToken, battlefieldPrompt(armed, lore, { ...n, setPieces: want.setPieces }), raw => {
      const list = (Array.isArray((raw as { battlefieldActions?: unknown })?.battlefieldActions) ? (raw as { battlefieldActions: unknown[] }).battlefieldActions : []).map(battlefieldAction).filter((a): a is BattlefieldAction => !!a).slice(0, want.setPieces);
      if (list.length < want.setPieces) return `it needs ${want.setPieces} set piece${want.setPieces === 1 ? '' : 's'}, each with name, telegraph, shape, save and damage dice.`;
      // One of its attacks again goes back; its damage and DC are what it bought.
      const wrong = list.filter(p => own.has(p.name.toLowerCase()));
      return wrong.length ? `each set piece must be a NEW move, not one of its attacks or actions: ${wrong.map(p => p.name).join(', ')}.` : list.map(p => ({ ...p, damage: fitBlow(p.damage, n.setPieceDamage, p.damageType, n), dc: n.dc }));
    }, 3) : Promise.resolve(null), // its signature moves: worth a third try rather than a boss without them
    want.setbacks ? Promise.all([composeSetbacks(armed, lore, want.setbacks, adapter, onToken), focused('movesets', adapter, onToken, movesetsPrompt(armed, lore, want.setbacks, n, hadTurns), raw => {
      const r = raw as { movesets?: unknown };
      // A phase adds NEW tricks: one that is an attack or action it already had adds nothing, so it goes; the rest stay,
      // at what it bought.
      const m = (Array.isArray(r?.movesets) ? r.movesets : []).map((x, i) => moveset(x, hadTurns + i + 1)).filter((x): x is Moveset => !!x).slice(0, want.setbacks)
        .map(x => ({ ...x, actions: x.actions.filter(a => !own.has(a.name.toLowerCase())).map(a => fitAction(a, n)) }));
      if (m.length === want.setbacks) return m;
      return `it needs exactly ${want.setbacks} movesets (each "roles" from the list and its actions); ${m.length} were usable.`;
    })]).then(([composed, movesets]) => ({ ...composed, ...(movesets ? { movesets } : {}) })) : Promise.resolve(null),
    want.lairActions && room ? focused('lair actions', adapter, onToken, lairPrompt(armed, lore, room, { ...n, lairActions: want.lairActions }), raw => {
      // Its numbers are the engine's either way, so a lair action that skipped its shape, save or dice gets plain ones
      // (20b left all three out on a retry) — only its name and what the room does are the model's to write.
      const list = (Array.isArray((raw as { lairActions?: unknown })?.lairActions) ? (raw as { lairActions: unknown[] }).lairActions : [])
        .map(a => battlefieldAction({ shape: 'sphere', save: 'dex', damage: '1d6', ...(a && typeof a === 'object' ? a : {}) })).filter((a): a is BattlefieldAction => !!a).slice(0, want.lairActions);
      // Fewer than bought still serve: one lands a round whatever, it just cycles fewer.
      if (!list.length) return `it needs ${want.lairActions} lair action${want.lairActions === 1 ? '' : 's'}, each with a name and what the room does ("telegraphs").`;
      return list.map(a => ({ ...a, damage: fitBlow(a.damage, n.lairDamage, a.damageType, n), dc: n.dc }));
    }) : Promise.resolve(null),
    want.actions ? focused('actions', adapter, onToken, actionsPrompt(armed, lore, want.actions, n), raw => {
      const list = (Array.isArray((raw as { actions?: unknown })?.actions) ? (raw as { actions: unknown[] }).actions : []).map((a, i) => enemyAction(a, hadActions + i, 0))
        .filter((a): a is EnemyAction => !!a && !own.has(a.name.toLowerCase())).slice(0, want.actions);
      if (list.length < want.actions) return `it needs exactly ${want.actions} new action${want.actions === 1 ? '' : 's'} of kind aoe, debuff or buff with what each kind needs.`;
      return list.map(a => fitAction((a.kind === 'aoe' || a.kind === 'debuff') && !a.recharge ? { ...a, recharge: 5 } : a, n));
    }) : Promise.resolve(null),
  ]);
  return { pieces, turns, lair, actions };
}

/** Its own attacks, actions and scores (the stats call), at what it bought (`n`) — never resisting `notResist`. */
export const writeStats = (seen: EnemyStatBlock, lore: string, n: BossNumbers, notResist: string[], adapter: StoryProviderAdapter, onToken: (t: string) => void) =>
  focused('stats', adapter, onToken, statsPrompt(seen, lore, n, notResist), raw => {
    const r = raw as { speed?: unknown; stats?: Record<string, unknown>; damageResistances?: unknown; damageVulnerabilities?: unknown; attacks?: unknown; actions?: unknown };
    const num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(lo, Math.min(hi, v))) : undefined;
    const scores = Object.fromEntries(ABILITIES.map(k => [k, num(r?.stats?.[k], 1, 30)]));
    if (ABILITIES.some(k => scores[k] === undefined)) return '"stats" needs all six scores (str, dex, con, int, wis, cha) as numbers.';
    const types = (v: unknown) => (Array.isArray(v) ? v : []).flatMap(t => DAMAGE_TYPES.find(d => d.toLowerCase() === String(t).toLowerCase()) ?? []);
    // What it bought, no more; never the party's own damage.
    const resist = types(r.damageResistances).filter(t => !notResist.includes(t)).slice(0, n.resistances);
    const attacks = boughtAttacks(bossAttacks(Array.isArray(r?.attacks) ? r.attacks.map(a => ({ bonus: n.hit, ...(a as object) })) : []), n);
    if (!attacks.length) return 'it needs 1-3 attacks, each with a name and "damage" dice.';
    const actions = (Array.isArray(r?.actions) ? r.actions : []).map((a, i) => enemyAction(a, i, 0)).filter((a): a is EnemyAction => !!a).slice(0, n.actions).map(a => fitAction(a, n));
    if (actions.length < n.actions) return `it needs exactly ${n.actions} action${n.actions === 1 ? '' : 's'} of kind aoe, debuff or buff with what each kind needs.`;
    return {
      hp: n.hp, ac: n.ac, speed: num(r.speed, 20, 60) ?? 30, stats: scores as unknown as EnemyStatBlock['stats'],
      damageResistances: resist, damageImmunities: [], damageVulnerabilities: types(r.damageVulnerabilities), attacks, multiattack: n.attacks,
      // Every action of the boss's is its big one: Recharge 5-6.
      actions: actions.map(a => ((a.kind === 'aoe' || a.kind === 'debuff') && !a.recharge ? { ...a, recharge: 5 } : a)),
    };
  });

/** The weapon its killer takes (the loot call) — its killer's reward: worth a third try rather than none. */
export const writeLoot = (armed: EnemyStatBlock, lore: string, adapter: StoryProviderAdapter, onToken: (t: string) => void) =>
  focused('loot', adapter, onToken, lootPrompt(armed, lore), raw => {
    const given = ((raw as { loot?: unknown })?.loot ?? {}) as Record<string, unknown>;
    const l = bossLoot(given);
    if (l?.extras.length) return l;
    // Every gap at once — named one at a time, a retry fixed that one and dropped another.
    const missing = ['name', 'base', 'description', 'found'].filter(k => !text(given[k]));
    if (!WEAPON_DAMAGE.test(dice(given.damage))) missing.push('"damage" as real weapon dice (1d8)');
    if (!['slashing', 'piercing', 'bludgeoning'].includes(String(given.damageType ?? '').toLowerCase())) missing.push('"damageType" slashing, piercing or bludgeoning');
    if (!l?.extras.length) missing.push('1-2 "extras"');
    return `the loot is missing: ${missing.join(', ')}. Return the whole loot again with every field.`;
  }, 3);

/** Which of its parts holds which of its abilities (the holds call): every part it has, its plan's and its own `extra`,
 * carrying the abilities it really has, by name — `pieces` are its set pieces. */
export async function writeHolds(armed: EnemyStatBlock, extra: BodyPartSpec[], pieces: BattlefieldAction[], adapter: StoryProviderAdapter, onToken: (t: string) => void): Promise<{ holds: Record<string, unknown> | null; parts: BodyPartSpec[] }> {
  const partNames = [...anatomyOf(bodyPlanFor(armed)).map(p => p.name), ...extra.map(p => p.name)];
  const abilities = [...armed.attacks, ...(armed.actions ?? []), ...pieces].map(a => a.name);
  const holds = partNames.length ? await focused('holds', adapter, onToken, holdsPrompt(armed, partNames, abilities), raw => {
    const map = (raw as { holds?: unknown })?.holds;
    return map && typeof map === 'object' ? map as Record<string, unknown> : 'return {"holds": {"part name": ["ability"]}}.';
  }) : null;
  // Every part it has, its plan's and its own, carrying what the holds call gave it (abilities it really has, by name).
  const byName = new Map(Object.entries(holds ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const allParts = [...anatomyOf(bodyPlanFor(armed)), ...extra.map(({ holds: _, ...p }) => p)];
  // A leg carries only what a leg does — a model hands it whatever is left over, and breaking it then stops a spell.
  const legMove = /kick|stomp|stamp|leap|pounce|charge|trampl|sweep/i;
  const parts = bossParts(allParts.map(p => ({ ...p, holds: ([] as unknown[]).concat(byName.get(p.name.toLowerCase()) ?? []).filter(h => p.kind !== 'leg' || legMove.test(String(h))) })), abilities).filter(p => p.holds?.length || !anatomyOf(bodyPlanFor(armed)).some(a => a.name === p.name));
  return { holds, parts };
}

/**
 * Its numbers and moves, bought for the party that reached it (dungeon/bossBudget.ts): the engine's numbers — HP, AC,
 * to-hit, DC, attacks a turn — set outright; the model writes its own attacks, actions, set pieces, setbacks with their
 * movesets, loot and which part holds what, and the engine fits their dice to what was bought (fitDice). A count of nothing skips its call (a
 * level 1 boss may have no set piece). Its CR becomes the one its whole threat matches (effectiveCr), so everything keyed to
 * CR reads what it really is. Streams; a failed call leaves its piece out.
 */
export async function writeBossBuild(concept: EnemyStatBlock, party: Character[], adapter: StoryProviderAdapter, onToken: (t: string) => void = () => {}, folder?: string, room?: string, lair = !!room): Promise<EnemyStatBlock> {
  const keep = keeper(folder);
  // Its lair is the room it's fought in (roomKey) — none at all (a test arena), no lair actions to buy; one not laid out
  // yet (dungeon generation, `lair` without `room`), bought now and written by its first milestone (fillBoss).
  const { build, numbers: n } = budgetFor(party, concept.weakness, lair);
  const lore = concept.lore ?? concept.appearance ?? concept.name;
  const notResist = theirDamage(build.party);
  const seen: EnemyStatBlock = { ...concept, hp: n.hp, ac: n.ac, cr: effectiveCr(n, build.party) };
  try {
    await keep('build.json', { build, numbers: n });
    const stats = await writeStats(seen, lore, n, notResist, adapter, onToken);
    if (stats) await keep('stats.json', stats);
    // Its own attacks failing leaves the ones it came with — at what it bought, so its numbers hold either way.
    const armed: EnemyStatBlock = { ...seen, ...(stats ?? { hp: n.hp, ac: n.ac, multiattack: n.attacks, attacks: boughtAttacks(seen.attacks, n) }) };

    // Its set pieces, turns and loot are written against its real attacks and numbers.
    const [{ pieces, turns, lair }, loot] = await Promise.all([
      writePieces(armed, lore, n, { actions: 0, setPieces: n.setPieces, setbacks: n.setbacks, lairActions: room ? n.lairActions : 0 }, adapter, onToken, room),
      writeLoot(armed, lore, adapter, onToken),
    ]);
    await Promise.all([pieces && keep('battlefield_actions.json', pieces), turns && keep('setbacks.json', turns), loot && keep('loot.json', loot), lair && keep('lair_actions.json', lair)]);

    const { holds, parts } = await writeHolds(armed, concept.parts ?? [], pieces ?? [], adapter, onToken);
    if (holds) await keep('holds.json', holds);

    // A vulnerability is the engine's own (damageVulnerabilities) — and it can't also resist or ignore that type.
    const weakness = concept.weakness;
    const vuln = weakness?.kind === 'vulnerability' ? weakness.damageType : undefined;
    const notVuln = (types: string[] | undefined) => types?.filter(t => t.toLowerCase() !== vuln?.toLowerCase());
    const { parts: _, ...unparted } = armed;
    const kitted = settle({
      ...unparted,
      ...(parts.length ? { parts } : {}),
      ...(pieces?.length ? { battlefieldActions: pieces } : {}),
      ...(turns ? turns : {}),
      ...(loot ? { loot } : {}),
      // Its legendary points and resistances are the engine's (combat/legendary.ts runs them on what it already has).
      ...(n.legendary ? { legendaryActions: n.legendary } : {}),
      ...(n.legendaryResistance ? { legendaryResistance: n.legendaryResistance } : {}),
      ...(lair?.length ? { lairActions: lair } : {}),
      ...(vuln ? {
        damageVulnerabilities: [...new Set([...armed.damageVulnerabilities ?? [], vuln])],
        damageResistances: notVuln(armed.damageResistances) ?? [], damageImmunities: notVuln(armed.damageImmunities) ?? [],
      } : {}),
      // Its lair waits for its room (lair without room): until then its pieces aren't all written.
      kitStage: 'built', build: { ...build, ...(room || !lair ? { filled: build.bought } : {}) },
    });
    logDebug(`[bossKit] ${concept.name} built for ${build.party.size} (pool ${build.pool}, refund ${build.refund}): CR ${kitted.cr}, ${kitted.hp} HP, ${stats ? 'own attacks' : 'template attacks'}, ${parts.length} parts, ${pieces?.length ?? 0} set pieces, ${turns?.setbacks.length ?? 0} setbacks${loot ? `, loot ${loot.name}` : ''}`);
    return kitted;
  } catch (err) {
    logError('dungeon/bossKit:writeBossBuild', err);
    return { ...seen, kitStage: 'built', build };
  }
}

/**
 * A milestone's refit (Max, 2026-10-23): its numbers bought again for `party` as they stand now — no model. HP, AC, to-hit,
 * DC, attacks a turn and every piece's dice set to the new purchase; of what it has written, the first of each that the
 * purchase pays for are used, the rest kept spare (build.spare) for a party worth more later. `missing` is what the
 * purchase pays for that was never written — fillBoss writes it.
 */
export function refitBoss(boss: EnemyStatBlock, party: Character[], lair: boolean): { boss: EnemyStatBlock; numbers: BossNumbers; missing: BossMissing } {
  const { build: bought, numbers: n } = budgetFor(party, boss.weakness, lair);
  const build: BossBuild = { ...bought, ...(boss.build?.written ? { written: true } : {}) };
  return { numbers: n, ...fitToPurchase(boss, build, n, lair) };
}

/**
 * Fits a boss to a purchase (`build.bought`, giving numbers `n`): its numbers set outright, every piece's dice fitted;
 * of what it has written, the first of each the purchase pays for are used and the rest kept spare. `missing` is what
 * the purchase pays for that was never written. The VDM's refit (refitBoss) and the co-GM boss builder (docs/CO-GM.md,
 * chunk 2c — any counts, uncapped) both fit through here.
 */
export function fitToPurchase(boss: EnemyStatBlock, build: BossBuild, n: BossNumbers, lair: boolean): { boss: EnemyStatBlock; missing: BossMissing } {
  const spare = boss.build?.spare ?? {};
  const split = <T>(own: T[] | undefined, kept: T[] | undefined, count: number): [T[], T[]] => {
    const all = [...own ?? [], ...kept ?? []];
    return [all.slice(0, count), all.slice(count)];
  };
  const [actions, spareActions] = split(boss.actions, spare.actions, n.actions);
  const [pieces, sparePieces] = split(boss.battlefieldActions, spare.battlefieldActions, n.setPieces);
  const [lairs, spareLairs] = split(boss.lairActions, spare.lairActions, lair ? n.lairActions : 0);
  const [setbacks, spareSetbacks] = split(boss.setbacks, spare.setbacks, n.setbacks);
  const [movesets, spareMovesets] = split(boss.movesets, spare.movesets, n.setbacks);
  // Never one of this party's own damage types, never its weakness.
  const vuln = boss.weakness?.kind === 'vulnerability' ? boss.weakness.damageType.toLowerCase() : undefined;
  const allResist = [...boss.damageResistances ?? [], ...spare.damageResistances ?? []];
  const notResist = theirDamage(build.party);
  const resist = allResist.filter(t => !notResist.includes(t) && t.toLowerCase() !== vuln).slice(0, n.resistances);
  const kept = Object.fromEntries(Object.entries({
    actions: spareActions, battlefieldActions: sparePieces, lairActions: spareLairs, setbacks: spareSetbacks, movesets: spareMovesets,
    damageResistances: allResist.filter(t => !resist.includes(t)),
  }).filter(([, v]) => v.length));
  const { actions: _a, battlefieldActions: _b, lairActions: _l, setbacks: _s, movesets: _m, legendaryActions: _la, legendaryResistance: _lr, ...rest } = boss;
  return {
    missing: { actions: n.actions - actions.length, setPieces: n.setPieces - pieces.length, setbacks: n.setbacks - setbacks.length, lairActions: lair ? n.lairActions - lairs.length : 0 },
    boss: {
      ...rest,
      hp: n.hp, ac: n.ac, cr: effectiveCr(n, build.party),
      // A GM's written attacks stay as they are, whoever it meets.
      ...(build.written ? { multiattack: boss.multiattack ?? 1, attacks: boss.attacks } : { multiattack: n.attacks, attacks: boughtAttacks(boss.attacks, n) }),
      damageResistances: resist,
      ...(actions.length ? { actions: actions.map(a => fitAction(a, n)) } : {}),
      ...(pieces.length ? { battlefieldActions: pieces.map(p => ({ ...p, damage: fitBlow(p.damage, n.setPieceDamage, p.damageType, n), dc: n.dc })) } : {}),
      ...(lairs.length ? { lairActions: lairs.map(a => ({ ...a, damage: fitBlow(a.damage, n.lairDamage, a.damageType, n), dc: n.dc })) } : {}),
      ...(setbacks.length ? { setbacks } : {}),
      ...(movesets.length ? { movesets: movesets.map(m => ({ ...m, actions: m.actions.map(a => fitAction(a, n)) })) } : {}),
      ...(n.legendary ? { legendaryActions: n.legendary } : {}),
      ...(n.legendaryResistance ? { legendaryResistance: n.legendaryResistance } : {}),
      build: { ...build, ...(Object.keys(kept).length ? { spare: kept } : {}), ...(boss.build?.filled ? { filled: boss.build.filled } : {}) },
    },
  };
}

/** Whether a refit left anything unwritten. */
export const anyMissing = (m: BossMissing): boolean => Object.values(m).some(v => v > 0);
/** Whether its pieces were already written for this purchase — what's still missing then, the model couldn't write. */
export const filledFor = (b: EnemyStatBlock): boolean => JSON.stringify(b.build?.filled) === JSON.stringify(b.build?.bought);

/**
 * A milestone (Max, 2026-10-23): refitted to `party` (refitBoss), then whatever that bought and it never had written —
 * a second set piece, a third setback, its lair actions once its room is known — written now, beside what it has, and
 * fitted. Run in the background as the party nears and at spawn, so nobody notices.
 */
export async function fillBoss(boss: EnemyStatBlock, party: Character[], adapter: StoryProviderAdapter, onToken: (t: string) => void = () => {}, room?: string): Promise<EnemyStatBlock> {
  const fit = refitBoss(boss, party, !!room);
  if (!anyMissing(fit.missing) || filledFor(fit.boss)) return fit.boss;
  const b = { ...fit.boss, build: { ...fit.boss.build!, filled: fit.boss.build!.bought } };
  const got = await writePieces(b, b.lore ?? b.appearance ?? b.name, fit.numbers, fit.missing, adapter, onToken, room);
  // A moveset goes with the setback at its place: only when every setback before has its own do new ones line up.
  const lined = (b.movesets?.length ?? 0) === (b.setbacks?.length ?? 0);
  const more: EnemyStatBlock = {
    ...b,
    actions: [...b.actions ?? [], ...got.actions ?? []],
    battlefieldActions: [...b.battlefieldActions ?? [], ...got.pieces ?? []],
    lairActions: [...b.lairActions ?? [], ...got.lair ?? []],
    setbacks: [...b.setbacks ?? [], ...got.turns?.setbacks ?? []],
    movesets: [...b.movesets ?? [], ...(lined ? got.turns?.movesets ?? [] : [])],
  };
  logDebug(`[bossKit] ${b.name} filled: ${got.actions?.length ?? 0} actions, ${got.pieces?.length ?? 0} set pieces, ${got.turns?.setbacks.length ?? 0} setbacks, ${got.lair?.length ?? 0} lair actions`);
  return settle(refitBoss(more, party, !!room).boss);
}

/**
 * The whole boss for the party to hand (Max, 2026-10-23): its concept, its build for them, then its clues — written from
 * its real moves and turns, so what a careful search finds is what the fight does. Milestones refit it after (fillBoss).
 * `lair` without `lairRoom`: lair actions bought, written once its room is laid out.
 */
export async function writeBossKit(boss: EnemyStatBlock, story: string, party: Character[], adapter: StoryProviderAdapter, onToken: (t: string) => void = () => {}, rooms: string[] = [], folder?: string, lairRoom?: string, lair = !!lairRoom): Promise<{ boss: EnemyStatBlock; clues: BossClue[] }> {
  const concept = await writeBossConcept(boss, story, adapter, onToken, folder);
  const built = party.length ? await writeBossBuild(concept, party, adapter, onToken, folder, lairRoom, lair) : concept;
  return { boss: built, clues: await writeBossClues(built, rooms, adapter, onToken, folder) };
}
