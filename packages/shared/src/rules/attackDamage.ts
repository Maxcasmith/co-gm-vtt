import { attackDamageType, type EnemyStatBlock, type ExtraDamage } from "../types/combat.ts";
import { diceAverage } from "./magicItemPoints.ts";

// A creature attack's damage, every type of it (its own dice and type, then its `extra`), and the dice that deal what it
// bought. Shared so Encounter Design shows a fitted attack exactly as the fight will roll it.

type Attack = EnemyStatBlock["attacks"][number];
type Hit = Pick<Attack, "name" | "damage" | "damageType" | "extra">;
/** One type of damage in a hit. Undefined type: one its name doesn't give away (attackDamageType). */
export type AttackDamage = Omit<ExtraDamage, "damageType"> & { damageType: string | undefined };

/** Everything one hit deals, its own damage first. */
export const attackDamages = (a: Hit): AttackDamage[] => [{ damage: a.damage, damageType: attackDamageType(a) }, ...(a.extra ?? [])];

const averageOf = (dice: string) => Math.max(0, diceAverage(dice));
/** What one hit deals on average, all its types together. A type whose bonus takes it below zero deals none, never less. */
export const attackAverage = (a: Hit): number => attackDamages(a).reduce((t, d) => t + averageOf(d.damage), 0);

/** One hit's damage in words: "2d6+3 Slashing + 1d8 Fire". */
export const attackDamageText = (a: Hit): string => attackDamages(a).map(d => (d.damageType ? `${d.damage} ${d.damageType}` : d.damage)).join(" + ");

// ── What the GM may write ──

/** Dice as a GM writes them: count, die, bonus. */
export const WRITTEN_DICE = /^(\d+)d(\d+)([+-]\d+)?$/;
/** The most of each thing: dice in one type, to-hit and damage bonus, types in a hit, attacks, and swings a turn. */
export const MAX_WRITTEN = { dice: 40, bonus: 50, types: 4, attacks: 10, perTurn: 10 };

// ── Fitting: dice for the damage it bought ──

/** What the party's wards cut off one blow of `type` (WardHook) — added to a blow's dice when they're fitted, so wards
 * are paid for like AC, by bosses (bossKit) and every other fight (encounterBuild). */
export const wardCut = (wards: Record<string, number> | undefined, type: string | undefined): number =>
  (type && wards?.[type.toLowerCase()]) || 0;

/**
 * A model's dice refitted to the number it was bought (dungeon/bossBudget.ts): its own die kept (a greataxe's d12 stays a
 * d12), the count and the bonus set so they average that. 20b wrote near the number but outside any tolerance a fair
 * share of the time (5 for 4, 11 for 15, 28 for 20 — 2026-10-23); the numbers are the engine's, so the engine fits them.
 */
export function fitDice(dice: string, target: number): string {
  const die = Number(dice.match(/d(\d+)/)?.[1] ?? 6);
  const each = (die + 1) / 2;
  const count = Math.max(1, Math.floor(target / each));
  const bonus = Math.round(target - count * each);
  return `${count}d${die}${bonus > 0 ? `+${bonus}` : bonus < 0 ? bonus : ""}`;
}

/** `fitDice` for an ordinary body, its die stepped down while it's far bigger than the target — "1d8-4" averages 0.5 but
 * crits for 12, a one-shot on a 7 HP hero; "1d4-2" averages the same and never can. */
export function fitBodyDice(dice: string, target: number): string {
  let die = Number(dice.match(/d(\d+)/)?.[1] ?? 6);
  for (const step of [12, 10, 8, 6, 4]) if (step < die && (die + 1) / 2 > target * 1.5) die = step;
  return fitDice(`1d${die}`, target);
}

/** The least an ordinary body's extra type is worth rolling: any roll deals at least 1, so splitting less than this
 * would deal more than was bought. Below it the whole hit is its own type. */
const LEAST_EXTRA = 2;

/** Attacks at what was bought: its to-hit, and each hit its share of the round, split between its types as they were
 * written. Each type has what the party's wards cut off it added back. A boss keeps every type, however small, as its
 * block is refitted from itself. */
export function fitAttacks(attacks: Attack[], n: { hit: number; round: number; attacks: number; wards: Record<string, number> }, boss = false): Attack[] {
  const fit = boss ? fitDice : fitBodyDice, each = n.round / n.attacks;
  return attacks.map(({ extra, ...a }) => {
    const total = attackAverage({ ...a, extra: extra ?? [] });
    const split = (extra ?? []).map(e => ({ ...e, target: total ? (each * averageOf(e.damage)) / total : 0 })).filter(e => boss || e.target >= LEAST_EXTRA);
    const own = each - split.reduce((t, e) => t + e.target, 0);
    return {
      ...a, bonus: n.hit, damage: fit(a.damage, own + wardCut(n.wards, attackDamageType(a))),
      ...(split.length ? { extra: split.map(({ target, ...e }) => ({ ...e, damage: fit(e.damage, target + wardCut(n.wards, e.damageType)) })) } : {}),
    };
  });
}
