import type { GmDifficulty, GmPartyMeasure, GmUnit, GmUnitPrice } from "../types/gmEncounter.ts";
import { priceBoss } from "./bossThreat.ts";
import { DIFFICULTY, priceUnit, UNIT_STEPS } from "./threat.ts";

/** Any unit of a GM's encounter against its own purse: an ordinary one by threat (priceUnit), a boss by its boss pool at
 * the fight's difficulty (priceBoss). Runs in the browser on every edit, and on the server for the whole fight. */
export function priceGmUnit(u: GmUnit, party: GmPartyMeasure, tier: GmDifficulty): GmUnitPrice {
  if (!u.boss) return priceUnit(u, party.measure, party.pool, tier);
  const { price } = priceBoss(party.measure, Math.round(party.pool * DIFFICULTY[tier].mult), party.inflicts, u.boss.bought, u.boss.weakness);
  const { hp, ac, hit, dc, attacks, round } = price.numbers;
  return { budget: price.pool, spent: price.spent, next: Object.fromEntries(UNIT_STEPS.map(k => [k, 0])) as GmUnitPrice["next"], numbers: { hp, ac, hit, dc, attacks, round }, cr: price.cr, boss: price };
}
