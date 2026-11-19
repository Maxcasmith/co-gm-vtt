import type { Character } from "../types/character.ts";
import { unarmoredMovementFt } from "../types/character.ts";
import { itemSpeedFt } from "./magicItemEffects.ts";
import { hasFeature } from "./features.ts";
import { isArmor } from "../types/items.ts";
import { armorSpeedPenaltyFt } from "./armorWear.ts";

// 2024 PHB Exhaustion: levels 1–6, cumulative. Each level is −2 to every D20 Test and −5 ft of
// Speed; level 6 kills; finishing a Long Rest removes one level.
export const EXHAUSTION_MAX = 6;

/** The D20 Test penalty at an Exhaustion level (0 at level 0). */
export const exhaustionPenalty = (level: number | undefined): number => (level ? -2 * Math.min(EXHAUSTION_MAX, Math.max(0, level)) : 0);

type SpeedSheet = { speed?: number | undefined; exhaustion?: number | undefined } & Partial<Pick<Character, "class" | "level" | "classes" | "equipment" | "inventory" | "attuned" | "stats" | "feats">>;

/** Fast Movement (Barbarian 5) and Roving (Ranger 6): +10 ft each while not wearing Heavy armor. */
function fastMovementFt(c: SpeedSheet): number {
  if (!c.class) return 0;
  const body = c.inventory?.find(i => i.id === c.equipment?.body);
  if (body && isArmor(body) && body.armorType === "heavy") return 0;
  return ["Fast Movement", "Roving"].filter(f => hasFeature(c as Pick<Character, "class" | "level" | "classes">, f)).length * 10;
}

/** Walking Speed with Unarmored Movement (Monk 2+), Fast Movement (Barbarian 5), Roving (Ranger 6) and the Boon of Speed (+30),
 * less armor worn under its Strength minimum (−10 ft), after Exhaustion — never below 0. */
export const speedFt = (c: SpeedSheet): number =>
  Math.max(0, (c.speed ?? 30) + unarmoredMovementFt(c) + fastMovementFt(c) + itemSpeedFt(c) + armorSpeedPenaltyFt(c) + (c.feats?.includes("Boon of Speed") ? 30 : 0) - 5 * Math.min(EXHAUSTION_MAX, Math.max(0, c.exhaustion ?? 0)));
