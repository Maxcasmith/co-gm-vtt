import type { Character, InventoryItem } from 'shared';
import { EXHAUSTION_MAX, classLevel, hasClassLevel, hasFeature, hitDiceLeft, hitDicePool, statMod, applyResourceRestRegain, resourceCurrent, resourceMax, trySpendResource } from 'shared';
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
  hitDiceUsedBySize: Record<string, number>;
  resourceUses: Record<string, number>;
  /** Exhaustion level after the rest — omitted when the rest didn't change it. */
  exhaustion?: number;
  /** Always present after a Long Rest (it drops expired items) — omitted on a Short Rest so its spread never touches inventory. */
  inventory?: InventoryItem[];
  /** Going hungry to a sixth Exhaustion level kills. */
  deathState?: 'dead';
  /** A Long Rest lifts every "not until a Long Rest" spell lock (Prayer of Healing). */
  spellRestLocks?: string[];
  spellCastsSinceLongRest?: Record<string, number>;
}

/** `fed`: the party's food pot met its target (rules/food.ts) — the caller takes the food out of packs. */
export function applyLongRest(char: Character, fed: boolean): RestOutcome {
  const maxHp = calcMaxHp(char);
  // RAW: HP fully restored, but Hit Dice only regain half your total (min 1), not all of them.
  const totalHitDice = char.level ?? 1;
  const restored = Math.max(1, Math.floor(totalHitDice / 2));
  // Restore the smallest spent dice first, retaining the existing recovery order.
  const used = spentHitDice(char).sort((a, b) => b - a);
  const remainingUsed = used.slice(0, Math.max(0, used.length - restored));
  const hitDiceUsed = remainingUsed.length;
  const hitDiceUsedBySize = countDice(remainingUsed);
  const resourceUses = applyResourceRestRegain(char, 'long');
  // Tinker's Magic items vanish the moment their owner finishes a Long Rest.
  // A crystal's or rod's spent spells come back (shared rules/orbLegend.ts).
  const inventory = (char.inventory ?? []).filter(i => !i.expiresOnLongRest).map(i => (i.focusSpent ? { ...i, focusSpent: [] } : i));
  if (!fed) {
    // Hungry: no level comes off, and one goes on. The sixth level kills (2024 PHB).
    const level = Math.min(EXHAUSTION_MAX, (char.exhaustion ?? 0) + 1);
    return {
      currentHp: level >= EXHAUSTION_MAX ? 0 : maxHp, maxHp, spellSlotsUsed: [], pactSlotsUsed: 0, hitDiceUsed, hitDiceUsedBySize, resourceUses, inventory,
      exhaustion: level, spellRestLocks: [], spellCastsSinceLongRest: {}, ...(level >= EXHAUSTION_MAX ? { deathState: 'dead' as const } : {}),
    };
  }
  // 2024 PHB: finishing a Long Rest removes 1 Exhaustion level.
  const exhaustion = char.exhaustion ? { exhaustion: char.exhaustion - 1 } : {};
  return { currentHp: maxHp, maxHp, spellSlotsUsed: [], pactSlotsUsed: 0, hitDiceUsed, hitDiceUsedBySize, resourceUses, inventory, spellRestLocks: [], spellCastsSinceLongRest: {}, ...exhaustion };
}

function countDice(dice: number[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const size of dice) counts[size] = (counts[size] ?? 0) + 1;
  return counts;
}

function spentHitDice(char: Character): number[] {
  const left = countDice(hitDiceLeft(char));
  return hitDicePool(char).filter(size => {
    if (!((left[size] ?? 0) > 0)) return true;
    left[size]!--;
    return false;
  });
}

/** `autoArcaneRecovery`: an offline Wizard's slots are picked for them (highest first); an online one picks on the after-rest overlay (rules/restChoices.ts). */
export function applyShortRest(char: Character, hitDiceSpent: number, bySize?: Record<string, number>, autoArcaneRecovery = true): RestOutcome {
  const conMod = statMod(char.stats.con);
  const maxHp = calcMaxHp(char);
  const current = char.currentHp ?? maxHp;
  // Legacy/offline callers spend largest first; players may choose each size independently.
  const dice = hitDiceLeft(char);
  const requested = bySize ? Object.fromEntries(Object.entries(bySize).map(([size, count]) =>
    [size, Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0])) : null;
  const selected = requested ? dice.filter(size => {
    if (!((requested[size] ?? 0) > 0)) return false;
    requested[size]!--;
    return true;
  }) : dice.slice(0, Math.max(0, Math.floor(hitDiceSpent || 0)));
  const hitDiceUsedBySize = countDice([...spentHitDice(char), ...selected]);
  const spend = selected.length;

  let hpGained = 0;
  for (const dieSize of selected) hpGained += Math.floor(Math.random() * dieSize) + 1 + conMod;
  hpGained = Math.max(0, hpGained);
  const currentHp = Math.min(maxHp, current + hpGained);

  // Pact Magic uniquely recovers on a short rest; other casters' slots don't.
  let spellSlotsUsed = [...(char.spellSlotsUsed ?? [])];
  let resourceUses = applyResourceRestRegain(char, 'short');

  // Arcane Recovery: once per Long Rest, finishing a Short Rest recovers expended slots whose
  // levels total up to half the Wizard level (rounded up), none of 6th level or higher.
  if (autoArcaneRecovery && hasClassLevel(char, 'Wizard') && resourceCurrent(char, 'arcaneRecovery') > 0 && spellSlotsUsed.slice(0, 5).some(n => n > 0)) {
    spellSlotsUsed = arcaneRecovery(spellSlotsUsed, Math.ceil(classLevel(char, 'Wizard') / 2));
    resourceUses = trySpendResource({ ...char, resourceUses }, 'arcaneRecovery') ?? resourceUses;
  }
  // Natural Recovery (Circle of the Land 6): the same, half the Druid level.
  if (autoArcaneRecovery && resourceCurrent({ ...char, resourceUses }, 'naturalRecoverySlots') > 0 && spellSlotsUsed.slice(0, 5).some(n => n > 0)) {
    spellSlotsUsed = arcaneRecovery(spellSlotsUsed, Math.ceil(classLevel(char, 'Druid') / 2));
    resourceUses = trySpendResource({ ...char, resourceUses }, 'naturalRecoverySlots') ?? resourceUses;
  }

  // Sorcerous Restoration (Sorcerer 5): once per Long Rest, finishing a Short Rest regains spent Sorcery Points, up to half
  // the Sorcerer level. ponytail: taken by itself, and only when it restores its whole amount — a short rest with a point
  // or so spent keeps it for later. A rest-overlay pick if players want it sooner.
  const restoreCap = Math.floor(classLevel(char, 'Sorcerer') / 2);
  const afterRegain = { ...char, resourceUses };
  if (restoreCap > 0 && resourceMax(afterRegain, 'sorcerousRestoration') > 0 && resourceCurrent(afterRegain, 'sorcerousRestoration') > 0 && resourceMax(afterRegain, 'sorceryPoints') - resourceCurrent(afterRegain, 'sorceryPoints') >= restoreCap) {
    resourceUses = { ...(trySpendResource(afterRegain, 'sorcerousRestoration') ?? resourceUses), sorceryPoints: resourceCurrent(afterRegain, 'sorceryPoints') + restoreCap };
  }

  // Ranger 10 Tireless (2024): a Short Rest reduces Exhaustion by 1.
  const exhaustion = char.exhaustion && hasFeature(char, 'Tireless') ? { exhaustion: char.exhaustion - 1 } : {};
  return { hpGained, currentHp, maxHp, spellSlotsUsed, pactSlotsUsed: 0, hitDiceUsed: spentHitDice(char).length + spend, hitDiceUsedBySize, resourceUses, ...exhaustion };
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
