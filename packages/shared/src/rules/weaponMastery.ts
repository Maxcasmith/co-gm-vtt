// Weapon Mastery (2024 PHB): a Barbarian, Fighter, Paladin, Ranger or Rogue picks kinds of weapons ("Longsword") and
// can use each one's Mastery property. Picks live in featureChoices[WEAPON_MASTERY_KEY], made at creation and added to
// on level-up (the classes' `option` choices). The engine side is api/src/combat/weaponMastery.ts.
import type { Character } from "../types/character.ts";
import type { Weapon } from "../types/items.ts";
import { SRD_WEAPONS } from "../types/itemCatalog.ts";
import { WEREWOLF_CLAWS_ID } from "../types/werewolf.ts";
import type { ChoiceOption, LevelChoice } from "./classes/common.ts";

export const WEAPON_MASTERY_KEY = "Weapon Mastery";

export type WeaponMastery = "Cleave" | "Graze" | "Nick" | "Push" | "Sap" | "Slow" | "Topple" | "Vex";

/** Each property's rule, as the picker and the sheet show it. */
export const WEAPON_MASTERIES: Record<WeaponMastery, string> = {
  Cleave: "Hit a creature with a melee attack and you can make one more attack against a second creature within 5 feet of it and your reach — no ability modifier to its damage unless negative. Once per turn.",
  Graze: "Miss a creature and you still deal damage equal to the ability modifier you used for the attack roll.",
  Nick: "The extra attack of the Light property is part of the Attack action instead of a Bonus Action. Once per turn.",
  Push: "Hit a Large or smaller creature and you push it 10 feet straight away from you.",
  Sap: "Hit a creature and it has Disadvantage on its next attack roll before the start of your next turn.",
  Slow: "Hit and damage a creature and its Speed drops by 10 feet until the start of your next turn. Doesn't stack.",
  Topple: "Hit a creature and it makes a Constitution save (DC 8 + the attack's ability modifier + Proficiency Bonus) or falls Prone.",
  Vex: "Hit and damage a creature and you have Advantage on your next attack roll against it before the end of your next turn.",
};

/** How many kinds each class picks at level 1. Barbarian and Fighter gain more as they level (their tables' choices). */
export const WEAPON_MASTERY_CLASSES: Record<string, number> = { Barbarian: 2, Fighter: 3, Paladin: 2, Ranger: 2, Rogue: 2 };

/** The kinds a class may pick: Barbarian melee weapons only; Rogue Simple, plus Martial with Finesse or Light (its training); the rest any. */
export function weaponMasteryOptions(className: string): ChoiceOption[] {
  return Object.values(SRD_WEAPONS)
    .filter(w => className === "Barbarian" ? w.range <= 10
      : className === "Rogue" ? w.properties.includes("simple") || w.properties.includes("finesse") || w.properties.includes("light")
      : true)
    .map(w => ({ name: w.name, description: `${w.mastery} — ${WEAPON_MASTERIES[w.mastery as WeaponMastery]}` }));
}

/** A level's "pick `count` more kinds" choice for a class's table. */
export const weaponMasteryChoice = (className: string, count: number): LevelChoice =>
  ({ kind: "option", key: WEAPON_MASTERY_KEY, label: "Weapon Mastery", count, options: weaponMasteryOptions(className) });

/** The Mastery property `character` can use with `weapon` — its kind has to be one they picked — else undefined.
 * A weapon saved before it carried its kind falls back to its name, and its property to the SRD table. */
export function activeMastery(character: Pick<Character, "featureChoices">, weapon: Pick<Weapon, "name" | "mastery" | "baseWeapon"> & { id?: string }): WeaponMastery | undefined {
  if (weapon.id === WEREWOLF_CLAWS_ID) return "Vex"; // WEREWOLF_CLAWS_MASTERY — Cursed Blood's Claws carry Vex for anyone
  const kind = weapon.baseWeapon ?? weapon.name;
  if (!character.featureChoices?.[WEAPON_MASTERY_KEY]?.includes(kind)) return undefined;
  const mastery = weapon.mastery ?? SRD_WEAPONS[kind]?.mastery;
  return mastery && mastery in WEAPON_MASTERIES ? mastery as WeaponMastery : undefined;
}

/** A weapon from outside the catalog (the DM's, a boss's) set to the SRD kind it names — matched loosely on its
 * baseWeapon, else its name — with that kind's Mastery property. The engine's, never the model's: an unknown kind is
 * dropped and the weapon has no Mastery. Anything that isn't a weapon passes through. */
export function stampWeaponKind<T extends { type?: string; name: string; baseWeapon?: string; mastery?: string }>(item: T): T {
  if (item.type !== "weapon") return item;
  const norm = (s: string | undefined) => s?.toLowerCase().replace(/[^a-z]/g, "");
  const kind = Object.keys(SRD_WEAPONS).find(k => norm(k) === norm(item.baseWeapon))
    ?? Object.keys(SRD_WEAPONS).find(k => norm(k) === norm(item.name));
  const { baseWeapon: _b, mastery: _m, ...rest } = item;
  return (kind ? { ...rest, baseWeapon: kind, mastery: SRD_WEAPONS[kind]!.mastery } : rest) as T;
}
