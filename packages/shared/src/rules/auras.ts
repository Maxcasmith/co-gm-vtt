import type { Character } from "../types/character.ts";
import type { Condition } from "../types/conditions.ts";
import { statMod } from "../types/character.ts";
import { hasFeature } from "./features.ts";

/** Who an aura reaches, from its holder's side: their side (`allies`), the other side (`enemies`), or everyone in it. */
export type AuraTarget = "allies" | "enemies" | "all";

/** What being inside does. Add a kind here and its reader in api combat/runtime/auras.ts. */
export type AuraEffect =
  /** A bonus to saving throws (Aura of Protection) — negative for a penalty on enemies. Two of the same name don't stack: the highest counts. */
  | { kind: "saveBonus"; value: (holder: Character) => number }
  /** Immunity to these conditions while inside (Aura of Devotion, Aura of Courage). */
  | { kind: "conditionImmunity"; conditions: Condition[] };

/**
 * An aura: an Emanation around its holder. Data, not code — a new aura (a homebrew subclass's, a magic item's) is one entry:
 * the feature that grants it, how far it reaches (a function, so it can grow with the sheet), who it touches, and what it
 * does. The holder must not be Incapacitated; `includesHolder` puts the holder inside their own aura.
 */
export interface AuraDef {
  name: string;
  /** The class or subclass feature that grants it (hasFeature). */
  feature: string;
  radiusFt: (holder: Character) => number;
  affects: AuraTarget;
  includesHolder: boolean;
  effect: AuraEffect;
}

/** Paladin 6's Aura of Protection is a 10-foot Emanation — 30 feet from Aura Expansion (18). The Paladin's other auras are "in your Aura of Protection". */
export const paladinAuraFt = (c: Character): number => (hasFeature(c, "Aura Expansion") ? 30 : 10);

export const AURA_DEFS: AuraDef[] = [
  // Paladin 6: you and allies add your Charisma modifier (minimum +1) to saving throws.
  { name: "Aura of Protection", feature: "Aura of Protection", radiusFt: paladinAuraFt, affects: "allies", includesHolder: true, effect: { kind: "saveBonus", value: c => Math.max(1, statMod(c.stats.cha)) } },
  // Oath of Devotion 7: Immunity to Charmed.
  { name: "Aura of Devotion", feature: "Aura of Devotion", radiusFt: paladinAuraFt, affects: "allies", includesHolder: true, effect: { kind: "conditionImmunity", conditions: ["Charmed"] } },
  // Paladin 10: Immunity to Frightened.
  { name: "Aura of Courage", feature: "Aura of Courage", radiusFt: paladinAuraFt, affects: "allies", includesHolder: true, effect: { kind: "conditionImmunity", conditions: ["Frightened"] } },
];

/** The auras this sheet radiates. */
export const aurasOf = (c: Character): AuraDef[] => AURA_DEFS.filter(a => hasFeature(c, a.feature));
