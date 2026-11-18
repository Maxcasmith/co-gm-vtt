// Armor's Strength minimum and Stealth Disadvantage (2024 PHB), for body armor and shields alike. An item carries its own
// values; one saved before they existed reads them off its catalog entry (by name, or a shield's variant).
import type { Character } from "../types/character.ts";
import type { Armor } from "../types/items.ts";
import { SRD_ARMOR } from "../types/armorCatalog.ts";
import { equippedArmor } from "./armorLegend.ts";
import { shieldSpec } from "./shields.ts";

export function armorRequirements(armor: Armor): { strength?: number | undefined; stealthDisadvantage?: boolean | undefined } {
  const base = armor.isShield ? shieldSpec(armor) : SRD_ARMOR[armor.name];
  return { strength: armor.strength ?? base?.strength, stealthDisadvantage: armor.stealthDisadvantage ?? base?.stealthDisadvantage };
}

/** −10 ft while any worn piece's Strength minimum is above the wearer's Strength (once, however many pieces). */
export function armorSpeedPenaltyFt(character: Pick<Partial<Character>, "inventory" | "equipment" | "stats">): number {
  const str = character.stats?.str;
  if (str === undefined) return 0;
  return equippedArmor(character).some(a => (armorRequirements(a).strength ?? 0) > str) ? -10 : 0;
}

/** The worn piece that gives Disadvantage on Stealth, if any. */
export const stealthDisadvantageFrom = (character: Pick<Partial<Character>, "inventory" | "equipment">): Armor | undefined =>
  equippedArmor(character).find(a => armorRequirements(a).stealthDisadvantage);
