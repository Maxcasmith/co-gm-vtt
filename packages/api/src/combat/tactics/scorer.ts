import { attackAverage, wandCoreSpellBonus, ABILITY_DEFS, aiCastRoute, consumableHealDice, spellcastingAbilityFor, calcAC, effectiveWeaponProfs, isPactWeapon, offhandAttackFor, resolveSpellDamageDice, castableSlotLevels, hasFightingStyle, spellSlotsLeft, statMod } from 'shared';
import type { AbilityKey, Character, Directive, RollModeSource, Spell, Weapon } from 'shared';
import type { Participant } from '../../domain/encounter.ts';
import type { TacticalContext } from '../ai/types.ts';
import { weaponFor } from '../runtime/ai.ts';
import { spellFor } from '../../routes/spells.ts';
import { getStateEngine } from '../../state.ts';
import { hookAttackModeSources } from '../stateEngine/attackModeSources.ts';
import { conditionModeSources, targetModeSources } from '../conditions/rollModeFor.ts';
import { averageDamage, gapBetween, hpOf, livingOpposing, maxHpOf, MELEE_REACH_FT, posOf } from '../ai/planEvaluator.ts';
import { selfHpPct } from './conditionEvaluator.ts';
import { bestAreaPlacement, type AreaPlacement } from './areaCast.ts';

/**
 * Every score is in one currency — expected HP swung this turn (damage dealt, HP restored,
 * damage avoided) — so a sword swing, a potion and a Disengage compare directly.
 */

/** Below this self-HP%, incoming damage starts to matter; `danger` scales 0→1 down to 0 HP. */
const RISK_THRESHOLD_PCT = 50;
/** Flat baseline for actions with no HP number of their own (Move, Dash, Dodge) — beats doing nothing, loses to any real attack. */
const UTILITY_BASELINE_SCORE = 1;
/** A healing consumable is worth this fraction of the HP it restores at full health, rising by `danger` as HP drops. */
const HEAL_BASE_WEIGHT = 0.5;
/**
 * What spending a level-1+ slot costs, divided by slots left — the last slot is held back harder
 * than the first. ponytail: flat guess in damage units, tune once played.
 */
const SLOT_VALUE = 3;
/**
 * A buff feature with no HP number of its own (Rage, Hunter's Mark, Bardic Inspiration) — about one
 * solid hit's worth, so it's taken ahead of a Move but a real heal or attack can still beat it.
 * ponytail: flat guess in damage units, tune once played.
 */
const FEATURE_SCORE = 5;
/** Target with no stat-block AC (shouldn't happen — attacks only resolve against creatures). */
const FALLBACK_AC = 12;

type RollMode = 'normal' | 'advantage' | 'disadvantage';

/** d20 + bonus ≥ AC, nat 1 always misses, nat 20 always hits (resolveHit), rolled twice for adv/dis. */
function hitChance(bonus: number, ac: number, mode: RollMode = 'normal'): number {
  const p = Math.min(19, Math.max(1, 21 - (ac - bonus))) / 20;
  return mode === 'advantage' ? 1 - (1 - p) ** 2 : mode === 'disadvantage' ? p ** 2 : p;
}

/** Same cancel-out rule as rollD20. */
function modeOf(sources: (RollModeSource | false | undefined)[]): RollMode {
  const live = sources.filter((s): s is RollModeSource => !!s);
  const adv = live.some(s => s.sign > 0);
  const dis = live.some(s => s.sign < 0);
  return adv === dis ? 'normal' : adv ? 'advantage' : 'disadvantage';
}

function danger(character: Character): number {
  return Math.max(0, (RISK_THRESHOLD_PCT - selfHpPct(character)) / RISK_THRESHOLD_PCT);
}

/** One round of `p`'s best swing at the actor, after the actor's AC. Players on the other side have no stat-block attacks here and read 0. */
function threatOf(p: Participant, myAc: number): number {
  return (p.creature?.attacks ?? []).reduce((best, a) => Math.max(best, hitChance(a.bonus, myAc) * attackAverage(a)), 0);
}

/** Summed threat of every living hostile within melee reach of the actor right now. */
function adjacentThreat(character: Character, ctx: TacticalContext): number {
  const self = posOf(ctx, ctx.actor);
  if (!self) return 0;
  const myAc = calcAC(character);
  return livingOpposing(ctx)
    .filter(p => gapBetween(ctx, ctx.actor, p) <= MELEE_REACH_FT)
    .reduce((sum, p) => sum + threatOf(p, myAc), 0);
}

/**
 * Advantage/Disadvantage the real resolver would roll with — conditions on either side, Faerie
 * Fire-style hooks, long range, ranged-with-a-hostile-adjacent. ponytail: skips obscurement and
 * darkness (need the async vision/LOS checks); add if the AI keeps shooting into fog.
 */
function attackMode(character: Character, target: Participant, ctx: TacticalContext, isRanged: boolean, normalRangeFt: number, attackKind: 'weapon' | 'spell', ability?: AbilityKey): RollMode {
  const engine = getStateEngine(ctx.cid);
  const self = posOf(ctx, ctx.actor);
  const there = posOf(ctx, target);
  const dist = self && there ? gapBetween(ctx, ctx.actor, target) : 0;
  const hostileAdjacent = !!self && livingOpposing(ctx).some(p => gapBetween(ctx, ctx.actor, p) <= MELEE_REACH_FT);
  return modeOf([
    ...conditionModeSources(character, 'attack', ability), ...targetModeSources(target.creature ?? {}, target, self && there ? dist : undefined),
    dist > normalRangeFt && { label: 'Long range', sign: -1 },
    isRanged && hostileAdjacent && { label: 'Hostile within 5 ft', sign: -1 },
    ...hookAttackModeSources(engine, ctx.actor.id, target.id, attackKind),
  ]);
}

/**
 * Expected damage capped at the target's remaining HP (overkill is wasted), plus — if the average
 * hit drops it — the swing it would have taken at the actor next round, since a dead enemy stops
 * attacking.
 */
function damageValue(avg: number, landChance: number, target: Participant, myAc: number): number {
  const hp = hpOf(target);
  if (hp <= 0 || avg <= 0) return 0;
  return landChance * (Math.min(avg, hp) + (avg >= hp ? threatOf(target, myAc) : 0));
}

/** Mirrors resolvePlayerAttack's to-hit/damage lines. `addStat` false = a true off-hand attack without the Two-Weapon Fighting style (offhandStatBonus). ponytail: skips Shillelagh's override and Bless-style roll mods. */
function weaponValue(character: Character, weapon: Weapon, addStat: boolean, target: Participant, ctx: TacticalContext): number {
  const isMelee = weapon.range <= 10;
  const strMod = statMod(character.stats.str);
  const dexMod = statMod(character.stats.dex);
  const useDex = !isMelee || (weapon.isFinesse && dexMod > strMod);
  const pact = isPactWeapon(character, weapon);
  const useCha = pact && statMod(character.stats.cha) > (useDex ? dexMod : strMod);
  const statBonus = useCha ? statMod(character.stats.cha) : useDex ? dexMod : strMod;
  const proficient = pact || weapon.properties?.some(p => effectiveWeaponProfs(character).includes(p as 'simple' | 'martial'));
  const toHit = statBonus + (proficient ? (character.proficiencyBonus ?? 2) : 0) + (weapon.attackBonus ?? 0)
    + (hasFightingStyle(character, 'Archery') && !isMelee ? 2 : 0);
  const mode = attackMode(character, target, ctx, !isMelee, weapon.range, 'weapon', useCha ? 'cha' : useDex ? 'dex' : 'str');
  const avg = averageDamage(weapon.damage) + (addStat ? statBonus : 0);
  return damageValue(avg, hitChance(toHit, target.creature?.ac ?? FALLBACK_AC, mode), target, calcAC(character));
}

/** Attack roll vs AC, save vs DC (half on success where the spell says so), or auto-hit. ponytail: single target only — an AoE's other victims aren't counted. */
function spellValue(character: Character, spell: Spell, target: Participant, ctx: TacticalContext): number {
  const dmgEffect = spell.combat?.onHit?.find(e => e.type === 'damage');
  if (!dmgEffect) return 0;
  const abilityMod = statMod(character.stats[spellcastingAbilityFor(character, spell.name)]);
  const dice = resolveSpellDamageDice(dmgEffect.scaling, character.level ?? 1, spell.level, abilityMod) ?? dmgEffect.scaling?.base;
  if (!dice) return 0;
  const prof = character.proficiencyBonus ?? 2;
  const core = wandCoreSpellBonus(character, spell.school);
  const combat = spell.combat!;
  let land = 1;
  if (combat.resolution === 'attack') {
    const mode = attackMode(character, target, ctx, combat.attackType === 'ranged', Infinity, 'spell');
    land = hitChance(abilityMod + prof + core, target.creature?.ac ?? FALLBACK_AC, mode);
  } else if (combat.resolution === 'save' && combat.save) {
    const saveMod = statMod(target.creature?.stats[combat.save.ability] ?? 10);
    const fail = Math.min(1, Math.max(0, (8 + prof + abilityMod + core - 1 - saveMod) / 20));
    land = fail + (1 - fail) * (combat.save.halfOnSave ? 0.5 : 0);
  }
  return damageValue(averageDamage(dice), land, target, calcAC(character));
}

/**
 * The best legal place to put an area spell's template (see bestAreaPlacement): worth is damage to the other side
 * minus damage to ours, so the AI catches as many enemies as it can and avoids its own. The directive's target
 * is only a hint; the template goes wherever it does the most.
 */
export function areaPlan(character: Character, spell: Spell, ctx: TacticalContext): AreaPlacement | undefined {
  return bestAreaPlacement(spell, ctx, p => (p.teamId === ctx.actor.teamId ? -1 : 1) * spellValue(character, spell, p, ctx));
}

/** Cost of burning a slot — 0 for cantrips, rising as the slots it could use run out. */
function slotCost(character: Character, spell: Spell): number {
  if (spell.level <= 0) return 0;
  const left = spellSlotsLeft(character);
  const usable = left.slots.slice(spell.level - 1).reduce((a, b) => a + b, 0)
    + (castableSlotLevels(character, spell.level).length > 0 ? left.pact : 0);
  return SLOT_VALUE / Math.max(1, usable);
}

/**
 * One number per eligible directive — executionLoop.ts picks the highest each decision point.
 * `character` must be fresh (HP, slots) — the loop re-reads it every iteration.
 */
export function scoreDirective(
  { directive, target }: { directive: Directive; target: Participant | undefined }, character: Character, ctx: TacticalContext,
): number {
  const risk = danger(character);
  switch (directive.kind) {
    case 'move': {
      if (directive.direction === 'away') {
        // Escaping is worth the damage it avoids; leaving reach without Disengage eats an OA from each adjacent hostile.
        const adj = adjacentThreat(character, ctx);
        return UTILITY_BASELINE_SCORE + risk * adj - (ctx.actor.disengaging ? 0 : adj);
      }
      return UTILITY_BASELINE_SCORE - (target ? risk * threatOf(target, calcAC(character)) : 0);
    }
    case 'disengage':
      return risk * adjacentThreat(character, ctx);
    case 'dash':
    case 'dodge': // Disadvantage on attacks against them — see targetModeSources
      return UTILITY_BASELINE_SCORE;
    case 'target':
      return 0; // unreachable — walkGroup never pushes a "target" directive as a candidate
    case 'useConsumable': {
      const item = character.inventory?.find(i => i.id === directive.itemId);
      const heal = item ? consumableHealDice(item) : null;
      if (!heal) return UTILITY_BASELINE_SCORE;
      const missing = Math.max(0, (character.maxHp ?? 0) - (character.currentHp ?? 0));
      return Math.min(averageDamage(heal), missing) * (HEAL_BASE_WEIGHT + risk);
    }
    case 'attackWithWeapon':
    case 'attackWithOffhand': {
      if (!target) return 0;
      const offhand = directive.kind === 'attackWithOffhand' ? offhandAttackFor(character) : undefined;
      const weapon = offhand?.weapon ?? weaponFor(character);
      const addStat = !offhand?.isOffhand || hasFightingStyle(character, 'Two-Weapon Fighting');
      return weaponValue(character, weapon, addStat, target, ctx);
    }
    case 'useFeature': {
      // Only usable features get here (executionLoop's featureUsable). A heal is worth what it restores.
      const ability = ABILITY_DEFS[directive.featureKey ?? ''];
      const heal = ability?.onUse.find(e => e.type === 'heal')?.scaling;
      if (!ability || (!heal && !ability.amountChoice)) return FEATURE_SCORE;
      const who = ability.target === 'self' ? ctx.actor : target;
      if (!who) return 0;
      const missing = Math.max(0, maxHpOf(who) - hpOf(who));
      const level = character.level ?? 1;
      const restores = heal ? averageDamage(resolveSpellDamageDice(heal, level, 0) ?? '0') + (ability.addLevelToHeal ? level : 0) : missing;
      return Math.min(restores, missing) * (HEAL_BASE_WEIGHT + risk);
    }
    case 'castSpell': {
      const spell = directive.spellName ? spellFor(character, directive.spellName) : undefined;
      if (!spell || !target) return 0;
      // An area hurts everyone in it: what it does to the other side, minus what it does to our own (and to us).
      if (aiCastRoute(spell) === 'area') {
        const placed = areaPlan(character, spell, ctx);
        return placed && placed.net > 0 ? placed.net - slotCost(character, spell) : 0;
      }
      return spellValue(character, spell, target, ctx) - slotCost(character, spell);
    }
  }
}
