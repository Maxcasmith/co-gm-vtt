import type { Character, InventoryItem } from 'shared';
import { EXHAUSTION_MAX, classLevel, hasClassLevel, hitDiceLeft, isRation, statMod, applyResourceRestRegain, resourceCurrent, trySpendResource } from 'shared';
import { calcMaxHp } from './combat/dice.ts';

// Elves have Trance — a 4-hour long rest instead of the usual 8. Short rest is always 1 hour.
export function restDurationHours(char: Character, restType: 'short' | 'long'): number {
  if (restType === 'short') return 1;
  return char.species === 'Elf' ? 4 : 8;
}

export interface RestOutcome {
  hpGained?: number;
  currentHp: number;
  maxHp: number;
  spellSlotsUsed: number[];
  pactSlotsUsed: number;
  hitDiceUsed: number;
  resourceUses: Record<string, number>;
  /** A Long Rest only — the XP banked for the "level up after a Long Rest" house rule. */
  xpAtLastLongRest?: number;
  /** Exhaustion level after the rest — omitted when the rest didn't change it. */
  exhaustion?: number;
  /** Always present after a Long Rest (it eats a ration and drops expired items) — omitted on a Short Rest so its spread never touches inventory. */
  inventory?: InventoryItem[];
  /** Going hungry to a sixth Exhaustion level kills. */
  deathState?: 'dead';
}

export function applyLongRest(char: Character): RestOutcome {
  const maxHp = calcMaxHp(char);
  // RAW: HP fully restored, but Hit Dice only regain half your total (min 1), not all of them.
  const totalHitDice = char.level ?? 1;
  const restored = Math.max(1, Math.floor(totalHitDice / 2));
  const hitDiceUsed = Math.max(0, (char.hitDiceUsed ?? 0) - restored);
  const resourceUses = applyResourceRestRegain(char, 'long');
  // Tinker's Magic items vanish the moment their owner finishes a Long Rest.
  const kept = (char.inventory ?? []).filter(i => !i.expiresOnLongRest);
  // Each Long Rest eats a day's rations (shared rules/rations.ts).
  const ration = kept.find(isRation);
  const inventory = ration
    ? kept.flatMap(i => (i !== ration ? [i] : i.quantity > 1 ? [{ ...i, quantity: i.quantity - 1 }] : []))
    : kept;
  if (!ration) {
    // Hungry: no level comes off, and one goes on. The sixth level kills (2024 PHB).
    const level = Math.min(EXHAUSTION_MAX, (char.exhaustion ?? 0) + 1);
    return {
      currentHp: level >= EXHAUSTION_MAX ? 0 : maxHp, maxHp, spellSlotsUsed: [], pactSlotsUsed: 0, hitDiceUsed, resourceUses, inventory,
      xpAtLastLongRest: char.xp ?? 0, exhaustion: level, ...(level >= EXHAUSTION_MAX ? { deathState: 'dead' as const } : {}),
    };
  }
  // 2024 PHB: finishing a Long Rest removes 1 Exhaustion level.
  const exhaustion = char.exhaustion ? { exhaustion: char.exhaustion - 1 } : {};
  return { currentHp: maxHp, maxHp, spellSlotsUsed: [], pactSlotsUsed: 0, hitDiceUsed, resourceUses, inventory, xpAtLastLongRest: char.xp ?? 0, ...exhaustion };
}

export function applyShortRest(char: Character, hitDiceSpent: number): RestOutcome {
  const conMod = statMod(char.stats.con);
  const maxHp = calcMaxHp(char);
  const current = char.currentHp ?? maxHp;
  // Multiclass: each die is its own class's size, biggest spent first (hitDicePool).
  const dice = hitDiceLeft(char);
  const spend = Math.max(0, Math.min(hitDiceSpent ?? 0, dice.length));

  let hpGained = 0;
  for (const dieSize of dice.slice(0, spend)) hpGained += Math.floor(Math.random() * dieSize) + 1 + conMod;
  hpGained = Math.max(0, hpGained);
  const currentHp = Math.min(maxHp, current + hpGained);

  // Pact Magic uniquely recovers on a short rest; other casters' slots don't.
  let spellSlotsUsed = [...(char.spellSlotsUsed ?? [])];
  let resourceUses = applyResourceRestRegain(char, 'short');

  // Arcane Recovery: once per Long Rest, finishing a Short Rest recovers expended slots whose
  // levels total up to half the Wizard level (rounded up), none of 6th level or higher.
  if (hasClassLevel(char, 'Wizard') && resourceCurrent(char, 'arcaneRecovery') > 0 && spellSlotsUsed.slice(0, 5).some(n => n > 0)) {
    spellSlotsUsed = arcaneRecovery(spellSlotsUsed, Math.ceil(classLevel(char, 'Wizard') / 2));
    resourceUses = trySpendResource({ ...char, resourceUses }, 'arcaneRecovery') ?? resourceUses;
  }

  // Ranger 10 Tireless (2024): a Short Rest reduces Exhaustion by 1.
  const exhaustion = char.exhaustion && classLevel(char, 'Ranger') >= 10 ? { exhaustion: char.exhaustion - 1 } : {};
  return { hpGained, currentHp, maxHp, spellSlotsUsed, pactSlotsUsed: 0, hitDiceUsed: (char.hitDiceUsed ?? 0) + spend, resourceUses, ...exhaustion };
}

/** Target an offline party member's Short Rest aims for, as a fraction of max HP. */
const OFFLINE_REST_TARGET = 0.9;

/**
 * Hit Dice an offline party member spends on a Short Rest: the fewest that, at the die's average
 * roll plus Con, bring them to at least 90% of max HP — capped by the dice they have left.
 * (d12, Con +0, 2/20 HP: 18 wanted, 6.5 a die, so 3 dice.)
 */
export function offlineHitDiceToSpend(char: Character): number {
  const maxHp = calcMaxHp(char);
  let missing = Math.ceil(maxHp * OFFLINE_REST_TARGET) - (char.currentHp ?? maxHp);
  if (missing <= 0) return 0;
  let spend = 0;
  for (const dieSize of hitDiceLeft(char)) {
    if (missing <= 0) break;
    missing -= Math.max(1, dieSize / 2 + 0.5 + statMod(char.stats.con));
    spend++;
  }
  return spend;
}

/** Arcane Recovery's pick: highest spent slot that still fits the remaining level budget first, 5th level at most. Returns the next used-counts. */
export function arcaneRecovery(spellSlotsUsed: number[], budget: number): number[] {
  const used = [...spellSlotsUsed];
  for (let level = Math.min(5, budget); level >= 1; level--) {
    while ((used[level - 1] ?? 0) > 0 && budget >= level) {
      used[level - 1]! -= 1;
      budget -= level;
    }
  }
  return used;
}
