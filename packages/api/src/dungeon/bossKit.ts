import type { BattlefieldAction, BodyPartSpec, BossLoot, BossWeakness, EnemyAction, EnemyStatBlock, Moveset, Setback } from 'shared';
import { BODY_PART_KINDS, BODY_PLANS, PICKABLE_ROLES } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { parseLlmJson } from '../utils/llmJson.ts';
import { logError, logDebug } from '../logger.ts';
import { setbackCount } from '../combat/setback.ts';
import { partsFor } from '../combat/bodyParts.ts';

/**
 * What makes a boss more than a big stat block, written in its own call once its numbers are settled: the parts that
 * carry its signature abilities (combat/bodyParts.ts), its telegraphed set pieces (combat/battlefield.ts) and its turns
 * in the fight (combat/setback.ts) and the weapon its killer takes (combat/finishHim.ts). Its own call because asking the one batched stat-block call for all of it lost the
 * boss's whole block on a small model. Everything comes back through the engine's sanitizers; a failed call leaves the
 * boss its stat block and nothing more.
 */

const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
const BF_SHAPES = ['cone', 'line', 'sphere', 'emanation'] as const;
const BF_CONDITIONS = ['Prone', 'Frightened', 'Restrained', 'Blinded', 'Poisoned'] as const;
const DICE = /^\d+d\d+([+-]\d+)?$/;
const text = (v: unknown): string | undefined => typeof v === 'string' && v.trim() ? v.trim() : undefined;
const clampFt = (ft: unknown, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round((typeof ft === 'number' && Number.isFinite(ft) ? ft : lo) / 5) * 5));

/** One battlefield action as the engine can run it, or undefined if anything it needs is missing. */
export function battlefieldAction(raw: unknown): BattlefieldAction | undefined {
  const a = raw as Partial<Record<keyof BattlefieldAction, unknown>> | null;
  const name = text(a?.name), telegraph = text(a?.telegraph);
  const shape = BF_SHAPES.find(s => s === a?.shape);
  const save = ABILITIES.find(s => s === (typeof a?.save === 'string' ? a.save.toLowerCase() : ''));
  const damage = typeof a?.damage === 'string' ? a.damage.replace(/\s/g, '') : '';
  if (!a || !name || !telegraph || !shape || !save || !DICE.test(damage)) return undefined;
  const condition = BF_CONDITIONS.find(c => c === a.condition);
  return {
    name, telegraph, shape, sizeFt: clampFt(a.sizeFt, 10, 60), damage, damageType: text(a.damageType) ?? 'Force',
    save, dc: Math.max(10, Math.min(22, Math.round(typeof a.dc === 'number' ? a.dc : 13))), halfOnSave: a.halfOnSave !== false,
    ...(condition ? { condition } : {}),
    ...(typeof a.moveFt === 'number' && a.moveFt > 0 ? { moveFt: clampFt(a.moveFt, 5, 60) } : {}),
  };
}

/** One setback as the engine can run it, or undefined. */
export function setback(raw: unknown): Setback | undefined {
  const s = raw as { line?: unknown; effect?: Partial<Record<string, unknown>> } | null;
  const line = text(s?.line), e = s?.effect;
  if (!line || !e) return undefined;
  switch (e.kind) {
    case 'hazard': {
      const save = ABILITIES.find(a => a === (typeof e.save === 'string' ? e.save.toLowerCase() : ''));
      const damage = typeof e.damage === 'string' ? e.damage.replace(/\s/g, '') : '';
      if (!save || !DICE.test(damage)) return undefined;
      return { line, effect: { kind: 'hazard', save, dc: Math.max(10, Math.min(20, Math.round(typeof e.dc === 'number' ? e.dc : 12))), damage, damageType: text(e.damageType) ?? 'Necrotic' } };
    }
    case 'reinforcements': return { line, effect: { kind: 'reinforcements', count: Math.max(1, Math.min(4, Math.round(typeof e.count === 'number' ? e.count : 2))) } };
    case 'enrage': case 'harden': return { line, effect: { kind: e.kind } };
    default: return undefined;
  }
}

const WEAPON_PROPERTIES = ['finesse', 'light', 'heavy', 'reach', 'thrown', 'two-handed', 'versatile', 'ammunition', 'loading', 'martial', 'simple'];
const WEAPON_DAMAGE = /^[12]d(4|6|8|10|12)$/;

/** Its weapon as the engine can build it — real weapon dice and damage type, a sane range — or undefined. */
export function bossLoot(raw: unknown): BossLoot | undefined {
  const l = raw as Partial<Record<keyof BossLoot, unknown>> | null;
  const name = text(l?.name), base = text(l?.base), description = text(l?.description), found = text(l?.found);
  const damage = typeof l?.damage === 'string' ? l.damage.replace(/\s/g, '').toLowerCase() : '';
  const damageType = ['slashing', 'piercing', 'bludgeoning'].find(t => t === (typeof l?.damageType === 'string' ? l.damageType.toLowerCase() : ''));
  if (!l || !name || !base || !description || !found || !damageType || !WEAPON_DAMAGE.test(damage)) return undefined;
  const properties = (Array.isArray(l.properties) ? l.properties : []).flatMap(p => typeof p === 'string' && WEAPON_PROPERTIES.includes(p.toLowerCase()) ? [p.toLowerCase()] : []);
  const ranged = properties.includes('ammunition') || properties.includes('thrown');
  const range = ranged ? clampFt(l.range, 20, 150) : properties.includes('reach') ? 10 : 5;
  const extras = (Array.isArray(l.extras) ? l.extras : []).flatMap(e => text(e) ? [text(e)!] : []).slice(0, 3);
  return { name, base, damage, damageType, range, properties: [...new Set(properties)], description, extras, found };
}

/** One action as the engine can run it (combat/ai/executor.ts) — aoe, debuff or buff with what each needs — or undefined. */
function enemyAction(raw: unknown, i: number, phase: number): EnemyAction | undefined {
  const a = raw as Partial<Record<string, unknown>> | null;
  const name = text(a?.name);
  if (!a || !name) return undefined;
  const id = `phase${phase}-${i}`;
  const range = clampFt(a.range, 5, 120);
  const save = ABILITIES.find(s => s === (typeof a.saveAbility === 'string' ? a.saveAbility.toLowerCase() : ''));
  const dc = typeof a.saveDC === 'number' ? Math.max(10, Math.min(22, Math.round(a.saveDC))) : undefined;
  const rounds = Math.max(1, Math.min(10, Math.round(typeof a.durationRounds === 'number' ? a.durationRounds : 2)));
  const recharge = a.recharge === 5 || a.recharge === 6 ? { recharge: a.recharge } : {};
  const damage = typeof a.damage === 'string' ? a.damage.replace(/\s/g, '') : '';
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

const DAMAGE_TYPES = ['Acid', 'Bludgeoning', 'Cold', 'Fire', 'Force', 'Lightning', 'Necrotic', 'Piercing', 'Poison', 'Psychic', 'Radiant', 'Slashing', 'Thunder'];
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

/** Parts of a known kind, holding only abilities the boss really has (by name, any case). */
export function bossParts(raw: unknown, abilities: string[]): BodyPartSpec[] {
  const known = new Map(abilities.map(a => [a.toLowerCase(), a]));
  return (Array.isArray(raw) ? raw : []).flatMap((p: Partial<Record<keyof BodyPartSpec, unknown>> | null) => {
    const name = text(p?.name);
    const kind = BODY_PART_KINDS.find(k => k === p?.kind);
    if (!name || !kind) return [];
    const holds = (Array.isArray(p!.holds) ? p!.holds : []).flatMap(h => typeof h === 'string' && known.has(h.toLowerCase()) ? [known.get(h.toLowerCase())!] : []);
    return [{ name, kind, ...(holds.length ? { holds } : {}) }];
  }).slice(0, 6);
}

function buildPrompt(boss: EnemyStatBlock, story: string, setbacks: number, rooms: string[]): string {
  const abilities = [...boss.attacks.map(a => `${a.name} (attack, ${a.damage})`), ...(boss.actions ?? []).map(a => `${a.name} (${a.kind})`)].join(', ');
  return `You are designing the climactic boss fight of a D&D 2024 (5.5e) dungeon. The boss's stat block is done — now write what makes the fight memorable. Players should feel smart for choosing where to aim and when to run.

Boss: ${boss.name} — ${boss.creatureType}, ${boss.size}, CR ${boss.cr}, ${boss.hp} HP, AC ${boss.ac}, body plan ${boss.bodyPlan ?? 'guess from its type'}.
Looks like: ${boss.appearance}
Its abilities: ${abilities}
${story ? `Story: ${story}\n` : ''}
Write:
1. "bodyPlan": ${BODY_PLANS.join('|')} — its body's shape.
2. "parts": 1-3 body parts that carry its signature abilities, each {"name", "kind": ${BODY_PART_KINDS.join('|')}, "holds": [names of its abilities or set pieces]}. A beholder's "petrifying eye stalk" (appendage) holds its Petrifying Ray; an axe-wielding giant's "right arm" (arm) holds its Greataxe; a dragon's "head" holds its breath. Name one like its body plan's own (head, left arm, right arm, tail) to replace that one. In the fight, breaking a part takes away what it holds.
3. "battlefieldActions": 2-3 telegraphed set pieces, its most dangerous moves. It readies one at the end of its turn — the party sees it coming and the area is marked on the map — and it lands at the start of its next turn on whoever is still in it, unless they stop it. Each {"name", "telegraph": one or two vivid present-tense sentences of what the party sees it begin ("The dragon rears up thirty feet, the cracks in its throat scales glowing like a forge") — never mechanics, "shape": cone|line|sphere|emanation (cone or line from it, a sphere centred anywhere within 90 ft, an emanation around it), "sizeFt": 10-60, "damage": dice one spell tier above its own actions (it can be dodged), "damageType", "save": ${ABILITIES.join('|')}, "dc", "halfOnSave": true unless the save avoids it entirely, "condition": optional ${BF_CONDITIONS.join('|')} on a failed save, "moveFt": optional feet it moves into position first (it takes to the air, leaps onto the altar)}. A part may hold one by name, so breaking that part stops it.
4. "setbacks": exactly ${setbacks}, its turns in the fight as its HP falls, in order. Each {"line": what it says or does as the fight turns, cinematic and in character ("The hag lets out a desperate cry: If you won't leave my lair, you'll become part of it! She dashes a vial to the floor and green mist pours out") — never mechanics, "effect": one of {"kind": "hazard", "save", "dc", "damage": small dice like 2d4, "damageType"} (the place turns on the party at the start of each of their turns), {"kind": "reinforcements", "count": 1-3} (help arrives), {"kind": "enrage"} (a frenzy: one more attack a turn, and its next set piece at once) or {"kind": "harden"} (AC +2)}. The line sets up its effect.
5. "loot": the weapon its killer takes from it — its own, made from what it is ("In the ashes that were once the Count you find his rapier, a long black blade; when you touch it you hear the whispers of the souls paid to the blood tithe"). {"name": its own name, "base": the real weapon it is (Rapier, Greataxe, Longbow…), "damage": that weapon's real dice (1d8), "damageType": slashing|piercing|bludgeoning, "range": feet for a ranged or thrown weapon, "properties": its real properties from ${WEAPON_PROPERTIES.join('|')}, "description": one or two sentences of what it looks and feels like, "extras": 1-2 short magical properties in rules-like words, drawn from what THIS boss was and did — its own powers turned to the wielder's use (a frost giant's axe might "deal an extra 1d6 cold damage on a hit"; a hag's knife might let you "cast Disguise Self once per day") — never these examples, "found": one or two sentences read aloud when the party finds it after the fight}.
5b. "movesets": exactly ${setbacks}, one for each setback, in order — how it fights from then on. Each turn of the fight it should fight DIFFERENTLY: a brute that starts wading in might, once wounded, back off into its mist and cast; a caster driven to fury might drop the spells and tear in. Each {"roles": 1-2 of ${PICKABLE_ROLES.join('|')} whose tactics it blends (Artillery keeps its distance and casts; Brute wades in; Cavalry picks off the isolated; Ranged shoots from range; Commander rallies its side), "actions": 1-3 actions it uses in that phase, each {"name", "kind": aoe|debuff|buff, "range": feet, and for aoe "radius", "damage": dice, "damageType", "saveAbility", "saveDC"; for debuff "durationRounds", "saveAbility", "saveDC", "rollPenaltyDie" or "acPenalty"; for buff "durationRounds", "rollBonusDie" or "acBonus"; optional "recharge": 5}. Match its roles: an Artillery phase needs a ranged aoe or debuff to cast.
6. "weakness": the one thing that turns this fight — what a party who paid attention can exploit. One of {"kind": "vulnerability", "damageType": ${DAMAGE_TYPES.join('|')}} (it takes double damage from it), {"kind": "condition", "condition": ${WEAK_CONDITIONS.join('|')}} (it can barely resist it), or {"kind": "part", "part": one of its parts by name} (that part breaks easily — best when it carries its greatest strength). Plus "lore": the plain truth of it in one sentence ("The griffin panics at thunder"). Make it fit what it is.
7. "clues": 2-3 things the party can find BEFORE the fight that hint at its weakness, its strengths or how it fights, without stating them — a story they can read ("Bodies nailed to the cliff, chests laid open by something like an executioner's axe, only larger" tells of a huge axe, so aim for the arm that holds it; "Claw marks gouged down from the ceiling" tells it strikes from above). Each {"room": one of: ${rooms.join(' | ') || 'none'}, "text": what a careful search finds there, "hideDC": 10-15}.

Return ONLY valid JSON: { "bodyPlan": "...", "parts": [...], "battlefieldActions": [...], "setbacks": [...], "movesets": [...], "loot": {...}, "weakness": {...}, "clues": [...] }`;
}

/**
 * The boss with its kit laid on, and the clues to it for the dungeon's other `rooms` — or the boss exactly as it came
 * and no clues, if the call fails. Streams, so the generation shows progress.
 */
export async function writeBossKit(boss: EnemyStatBlock, story: string, adapter: StoryProviderAdapter, onToken: (t: string) => void = () => {}, rooms: string[] = []): Promise<{ boss: EnemyStatBlock; clues: BossClue[] }> {
  try {
    const raw = parseLlmJson<Record<string, unknown>>(await adapter.stream(buildPrompt(boss, story, setbackCount(boss.cr), rooms), onToken));
    const battlefieldActions = (Array.isArray(raw.battlefieldActions) ? raw.battlefieldActions : []).map(battlefieldAction).filter((a): a is BattlefieldAction => !!a).slice(0, 3);
    const setbacks = (Array.isArray(raw.setbacks) ? raw.setbacks : []).map(setback).filter((s): s is Setback => !!s).slice(0, setbackCount(boss.cr));
    const movesets = (Array.isArray(raw.movesets) ? raw.movesets : []).map((m, i) => moveset(m, i + 1)).filter((m): m is Moveset => !!m).slice(0, setbacks.length);
    const parts = bossParts(raw.parts, [...boss.attacks, ...(boss.actions ?? []), ...battlefieldActions].map(a => a.name));
    const bodyPlan = BODY_PLANS.find(p => p === raw.bodyPlan) ?? boss.bodyPlan;
    const loot = bossLoot(raw.loot);
    const weakness = bossWeakness(raw.weakness, partsFor({ ...boss, ...(bodyPlan ? { bodyPlan } : {}), parts }).map(p => p.name));
    const clues = bossClues(raw.clues, rooms);
    // A vulnerability is the engine's own (damageVulnerabilities) — and it can't also resist or ignore that type.
    const vuln = weakness?.kind === 'vulnerability' ? weakness.damageType : undefined;
    const notVuln = (types: string[] | undefined) => types?.filter(t => t.toLowerCase() !== vuln?.toLowerCase());
    logDebug(`[bossKit] ${boss.name}: ${parts.length} parts, ${battlefieldActions.length} set pieces, ${setbacks.length} setbacks${loot ? `, loot ${loot.name}` : ''}${weakness ? `, weak: ${weakness.kind}` : ''}, ${clues.length} clues`);
    const kitted: EnemyStatBlock = {
      ...boss,
      ...(bodyPlan ? { bodyPlan } : {}),
      ...(parts.length ? { parts } : {}),
      ...(battlefieldActions.length ? { battlefieldActions } : {}),
      ...(setbacks.length ? { setbacks } : {}),
      ...(movesets.length ? { movesets } : {}),
      ...(loot ? { loot } : {}),
      ...(weakness ? { weakness } : {}),
      ...(vuln ? {
        damageVulnerabilities: [...new Set([...boss.damageVulnerabilities ?? [], vuln])],
        damageResistances: notVuln(boss.damageResistances) ?? [], damageImmunities: notVuln(boss.damageImmunities) ?? [],
      } : {}),
    };
    return { boss: kitted, clues };
  } catch (err) {
    logError('dungeon/bossKit:writeBossKit', err);
    return { boss, clues: [] };
  }
}
