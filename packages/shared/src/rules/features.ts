import type { AbilityKey, Character, CharacterClassLevel } from "../types/character.ts";
import { CLASS_SAVING_THROWS } from "../types/characterTraits.ts";
import { characterClasses } from "../types/character.ts";
import type { Spell } from "../types/spells.ts";
import { spellRangeFeet } from "../types/spells.ts";
import { featuresUpTo, spellClassFor } from "./classProgression.ts";
import { FIGHTING_STYLES } from "./srd.ts";

/**
 * The class entry (class, its level, subclass) whose table grants `name` — class or subclass, any
 * class the character has levels in. Feature-keyed mechanics gate on this instead of a class or
 * subclass name, so a subclass is plugged in by data alone: one that lists "Frenzy" gets Frenzy's
 * engine wiring, and swapping subclass swaps the mechanics with it. See docs/CLASS-DEV.md.
 */
export function featureSource(character: Pick<Character, "class" | "level" | "classes">, name: string): CharacterClassLevel | undefined {
  return characterClasses(character).find(c => featuresUpTo(c.class, c.level, c.subclass).some(f => f.name === name));
}

/** The lowest d20 a weapon or Unarmed Strike attack roll scores a Critical Hit on: 20, 19 with Improved Critical, 18 with
 * Superior Critical (Champion 3 / 15). */
export function critThreshold(character: Pick<Character, "class" | "level" | "classes"> | undefined): number {
  if (!character) return 20;
  return hasFeature(character, "Superior Critical") ? 18 : hasFeature(character, "Improved Critical") ? 19 : 20;
}

/** Hunter's Prey's pick (level-up / rest choice, featureChoices) is `option` — Colossus Slayer or Horde Breaker. */
export function huntersPrey(character: Pick<Character, "class" | "level" | "classes" | "featureChoices">, option: string): boolean {
  return featurePick(character, "Hunter's Prey", option);
}

/** The character has `feature` and picked `option` under it (Blessed Strikes' Divine Strike, Defensive Tactics' Escape the Horde). */
export function featurePick(character: Pick<Character, "class" | "level" | "classes" | "featureChoices">, feature: string, option: string): boolean {
  return hasFeature(character, feature) && !!character.featureChoices?.[feature]?.includes(option);
}

/**
 * The spell as this caster casts it, reshaped by their features — every cast path, the chat-intent range check and the map
 * read the copy:
 * - Druid 15 Improved Elemental Fury (Potent Spellcasting picked): a Druid cantrip reaching 10 feet or more reaches 300 feet
 *   farther.
 * - Draconic 18 Dragon Companion: Summon Dragon without Concentration, its duration 1 minute. ponytail: always (RAW: the
 *   caster's choice each cast — the hour-long Concentration version isn't offered).
 * - Ranger 20 Foe Slayer: Hunter's Mark's damage die is a d10.
 * - Bard 20 Words of Creation: Power Word Heal and Power Word Kill take a second creature within 10 feet of the first.
 */
export function asCastBy<S extends Pick<Spell, "name" | "level" | "range" | "combat" | "duration">>(
  character: Pick<Character, "class" | "level" | "classes" | "featureChoices" | "spellSources">, spell: S,
): S {
  const dragon = spell.name === "Summon Dragon" && hasFeature(character, "Dragon Companion") ? { ...spell, duration: "1 minute" } : spell;
  const marked = dragon.name === "Hunter's Mark" && dragon.combat?.hooks && hasFeature(character, "Foe Slayer")
    ? { ...dragon, combat: { ...dragon.combat, hooks: dragon.combat.hooks.map(h => (h.type === "onHitBonusDamage" && h.scaling ? { ...h, scaling: { ...h.scaling, base: "1d10" } } : h)) } }
    : dragon;
  const reshaped = (marked.name === "Power Word Heal" || marked.name === "Power Word Kill") && marked.combat && hasFeature(character, "Words of Creation")
    ? { ...marked, combat: { ...marked.combat, targetsMax: 2, targetsWithinFt: 10 } }
    : marked;
  if (reshaped.level !== 0 || !reshaped.combat || !hasFeature(character, "Improved Elemental Fury")
    || !featurePick(character, "Elemental Fury", "Potent Spellcasting") || spellClassFor(character, reshaped.name) !== "Druid") return reshaped;
  const ft = spellRangeFeet(reshaped, character.level);
  if (!(ft >= 10) || !Number.isFinite(ft)) return reshaped;
  return { ...reshaped, combat: { ...reshaped.combat, rangeFtOverride: ft + 300, rangeFtByLevel: undefined } };
}

/** The saving throws a character adds Proficiency to: their first class's two, all six with Disciplined Survivor (Monk 14),
 * Wisdom and Charisma too with Slippery Mind (Rogue 15). Combat saves, the sheet and measureHero all read this. */
export function proficientSaves(character: Pick<Character, "class" | "level" | "classes">): AbilityKey[] {
  if (hasFeature(character, "Disciplined Survivor")) return ["str", "dex", "con", "int", "wis", "cha"];
  const own: AbilityKey[] = [...(CLASS_SAVING_THROWS[character.class] ?? [])];
  return hasFeature(character, "Slippery Mind") ? [...new Set<AbilityKey>([...own, "wis", "cha"])] : own;
}

/** Wizard 18 Spell Mastery: one of its two picks (level 1 and level 2) — cast at its own level without a slot, at will. */
export function spellMastery(character: Pick<Character, "class" | "level" | "classes" | "featureChoices">, spellName: string): boolean {
  return hasFeature(character, "Spell Mastery") && ["Spell Mastery (1st)", "Spell Mastery (2nd)"].some(k => character.featureChoices?.[k]?.includes(spellName));
}

/** Epic Boon of Irresistible Offense — Overwhelming Strike: a natural 20 on an attack roll deals extra damage equal to the
 * ability score the boon raised. ponytail: the higher of Strength and Dexterity (the boon's two; the pick isn't stored). */
export function overwhelmingStrike(character: Pick<Character, "class" | "level" | "classes" | "stats"> & Partial<Pick<Character, "feats">>): number {
  return hasFeature(character, "Boon of Irresistible Offense") ? Math.max(character.stats.str, character.stats.dex) : 0;
}

/** Hit Points a feature adds to the maximum (Draconic Resilience: 3 at Sorcerer 3, +1 each Sorcerer level after — the
 * Sorcerer level). Level-up adds the change (levelUpHitPoints' `after`); calcMaxHp's sheet-less fallback the whole. */
export function featureHitPoints(character: Pick<Character, "class" | "level" | "classes"> & Partial<Pick<Character, "feats">>): number {
  const draconic = featureSource(character, "Draconic Resilience");
  // Epic Boon of Fortitude: +40.
  return (draconic ? draconic.level : 0) + (character.feats?.includes("Boon of Fortitude") ? 40 : 0);
}

/** A class or subclass feature the character has — or a feat taken at an Ability Score Improvement / Epic Boon level
 * (`feats`: Boon of Truesight), so a feat's mechanic plugs into the same feature-keyed points. */
export function hasFeature(character: Pick<Character, "class" | "level" | "classes"> & Partial<Pick<Character, "feats">>, name: string): boolean {
  return !!featureSource(character, name) || !!character.feats?.includes(name);
}

/** Every Fighting Style the character has: the first pick (`fightingStyle`), a later class's (featureChoices "Fighting
 * Style…" keys — a Paladin's after a Fighter's), and any taken as a feat at an Ability Score Improvement. Includes the
 * class-only stand-ins (Blessed Warrior, Druidic Warrior) a style key may hold. */
export function fightingStyles(character: Pick<Character, "fightingStyle" | "featureChoices" | "feats">): string[] {
  const styleKeys = Object.entries(character.featureChoices ?? {}).filter(([k]) => k.startsWith("Fighting Style") || k === "Additional Fighting Style");
  const asFeats = (character.feats ?? []).filter(f => FIGHTING_STYLES.some(s => s.name === f));
  return [...new Set([character.fightingStyle, ...styleKeys.flatMap(([, v]) => v), ...asFeats].filter((s): s is string => !!s))];
}

/** Whether the character has this Fighting Style, however it got it — every style mechanic reads this, never `fightingStyle` alone. */
export function hasFightingStyle(character: Pick<Character, "fightingStyle" | "featureChoices" | "feats"> | undefined, name: string): boolean {
  return !!character && fightingStyles(character).includes(name);
}

/** Attacks one Attack action makes (2024 PHB): Extra Attack 2, Two Extra Attacks 3, Three Extra Attacks 4 — two classes'
 * Extra Attack don't add up. Thirsting Blade (Devouring Blade) gives 2 (3), with the pact weapon only, so a weapon id is
 * asked for: without one the invocation counts for nothing. */
export function attacksPerAction(character: Pick<Character, "class" | "level" | "classes" | "invocations" | "pactWeapon">, weaponId?: string): number {
  const feature = hasFeature(character, "Three Extra Attacks") ? 4 : hasFeature(character, "Two Extra Attacks") ? 3 : hasFeature(character, "Extra Attack") ? 2 : 1;
  const inv = character.invocations ?? [];
  const pact = weaponId && character.pactWeapon?.itemId === weaponId && inv.includes("Thirsting Blade") ? (inv.includes("Devouring Blade") ? 3 : 2) : 1;
  return Math.max(feature, pact);
}

/**
 * Monk 6 Empowered Strikes (2024 PHB): an Unarmed Strike can deal Force instead of its normal type — Force, unless the
 * target shrugs Force off and not the normal type. ponytail: RAW the monk picks per hit; the better one is the pick.
 */
export function empoweredStrikeType(character: Pick<Character, "class" | "level" | "classes">, weaponId: string | undefined, normal: string, resists: (type: string) => boolean): string | undefined {
  if (weaponId !== "unarmed-strike" || !hasFeature(character, "Empowered Strikes")) return undefined;
  return resists("Force") && !resists(normal) ? undefined : "Force";
}
