import type { Character } from "../types/character.ts";
import type { Condition } from "../types/conditions.ts";
import { statMod } from "../types/character.ts";
import { hasFeature } from "./features.ts";
import { NATURES_WARD } from "../types/characterTraits.ts";

/** Who an aura reaches, from its holder's side: their side (`allies`), the other side (`enemies`), or everyone in it. */
export type AuraTarget = "allies" | "enemies" | "all";

/** What being inside does. Add a kind here and its reader in api combat/runtime/auras.ts. */
export type AuraEffect =
  /** A bonus to saving throws (Aura of Protection) — negative for a penalty on enemies. Two of the same name don't stack: the highest counts. */
  | { kind: "saveBonus"; value: (holder: Character) => number }
  /** Immunity to these conditions while inside (Aura of Devotion, Aura of Courage). */
  | { kind: "conditionImmunity"; conditions: Condition[] }
  /** Half Cover while inside: +2 AC against attacks and to Dexterity saves (Nature's Sanctuary). */
  | { kind: "halfCover" }
  /** Resistance to these damage types while inside (Nature's Sanctuary's Nature's Ward type). */
  | { kind: "resistance"; types: (holder: Character) => string[] }
  /** An ally at 0 Hit Points who starts its turn inside regains this many (Aura of Life). */
  | { kind: "dyingHeal"; amount: number }
  /** A flat bonus to checks with one skill while inside (Pass without Trace's +10 Stealth). */
  | { kind: "checkBonus"; skill: string; value: number };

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
  /** A temporary aura: on only while the holder has a hook from this source (an activated feature's). Unset: always on. */
  whileSource?: string;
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
  // Oath of Devotion 15 Smite of Protection: after casting Divine Smite, you and allies in your Aura of Protection have Half
  // Cover until the start of your next turn (the marker is put on at the smite's hit, combatAttack.ts).
  { name: "Smite of Protection", feature: "Smite of Protection", whileSource: "Smite of Protection", radiusFt: paladinAuraFt, affects: "allies", includesHolder: true, effect: { kind: "halfCover" } },
  // Circle of the Land 14 Nature's Sanctuary, while it's up (a Magic action and a Wild Shape use, 1 minute): Half Cover and
  // the Nature's Ward Resistance for the druid and allies in it. ponytail: RAW a 15-foot Cube the druid places within 120
  // feet and can move; here it's around the druid, 10 feet.
  { name: "Nature's Sanctuary", feature: "Nature's Sanctuary", whileSource: "Nature's Sanctuary", radiusFt: () => 10, affects: "allies", includesHolder: true, effect: { kind: "halfCover" } },
  { name: "Nature's Sanctuary (ward)", feature: "Nature's Sanctuary", whileSource: "Nature's Sanctuary", radiusFt: () => 10, affects: "allies", includesHolder: true, effect: { kind: "resistance", types: c => { const t = NATURES_WARD[c.featureChoices?.["Land"]?.[0] ?? ""]; return t ? [t] : []; } } },
];

/** The auras this sheet radiates. */
export const aurasOf = (c: Character): AuraDef[] => AURA_DEFS.filter(a => hasFeature(c, a.feature));
