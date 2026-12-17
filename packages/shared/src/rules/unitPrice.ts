import type { GmDifficulty, GmPartyMeasure, GmUnit, GmUnitPrice } from "../types/gmEncounter.ts";
import type { EnemyStatBlock } from "../types/combat.ts";
import { fitAttacks } from "./attackDamage.ts";
import { priceBoss } from "./bossThreat.ts";
import { DIFFICULTY, priceUnit, UNIT_STEPS, unitNumbers } from "./threat.ts";

const bossOf = (u: GmUnit & { boss: object }, party: GmPartyMeasure, tier: GmDifficulty) =>
  priceBoss(party.measure, Math.round(party.pool * DIFFICULTY[tier].mult), party.inflicts, u.boss.bought, u.boss.weakness, u.written ? u.base : undefined);
const isBoss = (u: GmUnit): u is GmUnit & Required<Pick<GmUnit, "boss">> => !!u.boss;

/** Any unit of a GM's encounter against its own purse: an ordinary one by threat (priceUnit), a boss by its boss pool at
 * the fight's difficulty (priceBoss). Runs in the browser on every edit, and on the server for the whole fight. */
export function priceGmUnit(u: GmUnit, party: GmPartyMeasure, tier: GmDifficulty): GmUnitPrice {
  if (!isBoss(u)) return priceUnit(u, party.measure, party.pool, tier);
  const { price } = bossOf(u, party, tier);
  const { hp, ac, hit, dc, attacks, round } = price.numbers;
  return { budget: price.pool, spent: price.spent, next: Object.fromEntries(UNIT_STEPS.map(k => [k, 0])) as GmUnitPrice["next"], numbers: { hp, ac, hit, dc, attacks, round }, cr: price.cr, boss: price };
}

/** Its attacks as the fight would roll them against this party, and how many it makes a turn: the GM's own when written,
 * else fitted to what it bought (as composeUnit and fitToPurchase fit them). */
export function unitAttacks(u: GmUnit, party: GmPartyMeasure, tier: GmDifficulty): Pick<EnemyStatBlock, "attacks"> & { multiattack: number } {
  if (u.written) return { attacks: u.base.attacks, multiattack: u.base.multiattack ?? 1 };
  const n = isBoss(u) ? bossOf(u, party, tier).n : unitNumbers(u, party.measure);
  return { attacks: fitAttacks(u.base.attacks, n, isBoss(u)), multiattack: n.attacks };
}
