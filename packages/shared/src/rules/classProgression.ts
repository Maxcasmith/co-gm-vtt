import type { AbilityKey, Character } from "../types/character.ts";
import { CLASS_SPELLCASTING_ABILITY, spellSlotTable } from "../types/character.ts";
import { featureSpellFor } from "../types/featureSpells.ts";
import { ELDRITCH_INVOCATIONS, PACT_OF_THE_TOME } from "./srd.ts";
import type { SourceId } from "./contentSources.ts";
import type { ClassFeature, ClassProgression, LevelChoice, Subclass } from "./classes/common.ts";
import { artificer } from "./classes/artificer.ts";
import { barbarian, pathOfTheBerserker } from "./classes/barbarian.ts";
import { bard, collegeOfLore } from "./classes/bard.ts";
import { cleric, lifeDomain } from "./classes/cleric.ts";
import { circleOfTheLand, druid, landCircleSpells } from "./classes/druid.ts";
import { champion, fighter } from "./classes/fighter.ts";
import { monk, warriorOfTheOpenHand } from "./classes/monk.ts";
import { oathOfDevotion, paladin } from "./classes/paladin.ts";
import { hunter, ranger } from "./classes/ranger.ts";
import { rogue, thief } from "./classes/rogue.ts";
import { draconicSorcery, sorcerer } from "./classes/sorcerer.ts";
import { fiendPatron, warlock } from "./classes/warlock.ts";
import { evoker, wizard } from "./classes/wizard.ts";

export type { ClassFeature, ClassProgression, LevelChoice, Subclass } from "./classes/common.ts";
export type { ChoiceOption, FeatCategory } from "./classes/common.ts";

/** 2024 PHB class tables, levels 1-20 (Artificer: Eberron: Forge of the Artificer). */
export const CLASS_PROGRESSION: Record<string, ClassProgression> = {
  Artificer: artificer, Barbarian: barbarian, Bard: bard, Cleric: cleric, Druid: druid, Fighter: fighter, Monk: monk,
  Paladin: paladin, Ranger: ranger, Rogue: rogue, Sorcerer: sorcerer, Warlock: warlock, Wizard: wizard,
};

/** Subclasses per class. SRD 5.2.1 ones only for now; others get added with their book's `source`. */
export const SUBCLASSES: Record<string, Subclass[]> = {
  Artificer: [],
  Barbarian: [pathOfTheBerserker], Bard: [collegeOfLore], Cleric: [lifeDomain], Druid: [circleOfTheLand],
  Fighter: [champion], Monk: [warriorOfTheOpenHand], Paladin: [oathOfDevotion], Ranger: [hunter], Rogue: [thief],
  Sorcerer: [draconicSorcery], Warlock: [fiendPatron], Wizard: [evoker],
};

/** Level-1 class features — what character creation shows. */
export const CLASS_FEATURES: Record<string, ClassFeature[]> = Object.fromEntries(
  Object.entries(CLASS_PROGRESSION).map(([cls, p]) => [cls, p.levels[1]?.features ?? []]),
);

export function subclassesFor(className: string, enabled: ReadonlySet<SourceId>): Subclass[] {
  return (SUBCLASSES[className] ?? []).filter(s => enabled.has(s.source));
}

function findSubclass(className: string, subclass: string | undefined): Subclass | undefined {
  return subclass ? SUBCLASSES[className]?.find(s => s.name === subclass) : undefined;
}

/** Every spellSources label a level's choices can record under — spell picks' keys, including ones an option unlocks (Blessed Warrior, Thaumaturge). */
function choiceSpellKeys(choices: LevelChoice[] | undefined): string[] {
  return (choices ?? []).flatMap(c => {
    const unlocked = c.kind === "option" ? c.options : c.kind === "fightingStyle" ? c.extra ?? [] : [];
    return [...(c.kind === "spell" ? [c.key] : []), ...choiceSpellKeys(unlocked.flatMap(o => (o.then ? [o.then] : [])))];
  });
}

/** The class a spellSources label belongs to: the class itself, one of its subclasses, a label one of
 * its levels records spells under (Mystic Arcanum, Paladin's Smite, Blessed Warrior), or a Warlock
 * invocation/pact. Undefined for a feat or species source. */
function classOfSpellSource(source: string): string | undefined {
  if (source in CLASS_SPELLCASTING_ABILITY) return source;
  if (source === PACT_OF_THE_TOME.label || ELDRITCH_INVOCATIONS.some(i => i.name === source)) return "Warlock";
  const levelsOf = (cls: string) => [CLASS_PROGRESSION[cls]!.levels, ...(SUBCLASSES[cls] ?? []).map(s => s.levels)].flatMap(l => Object.values(l));
  return Object.keys(CLASS_PROGRESSION).find(cls =>
    (SUBCLASSES[cls] ?? []).some(s => s.name === source) ||
    levelsOf(cls).some(l => l.spellSource === source || choiceSpellKeys(l.choices).includes(source)));
}

/**
 * The ability a known spell is cast with (attack bonus, save DC, ability-mod damage and healing): its
 * source class's, so a Wizard with a level of Cleric casts Cleric spells off Wisdom (2024 PHB
 * multiclassing). ponytail: feat and species spells (Magic Initiate, a Tiefling's legacy) let the
 * player pick Int/Wis/Cha, which isn't recorded — they fall back to the first class, as before.
 */
export function spellcastingAbilityFor(character: Pick<Character, "class" | "spellSources">, spellName: string): AbilityKey {
  const feature = featureSpellFor(spellName);
  if (feature) return feature.ability;
  return CLASS_SPELLCASTING_ABILITY[spellClassFor(character, spellName)] ?? CLASS_SPELLCASTING_ABILITY[character.class] ?? "int";
}

/** The class a known spell is cast as ("a Sorcerer spell" — Elemental Affinity): its source's class, else the first class. */
export function spellClassFor(character: Pick<Character, "class" | "spellSources">, spellName: string): string {
  const source = character.spellSources?.[spellName];
  return (source && classOfSpellSource(source)) || character.class;
}

interface SourcedFeature extends ClassFeature {
  level: number;
  /** The subclass name for a subclass feature, else the class. */
  source: string;
}

/** A spell a level grants outright, with the spellSources label it's recorded under. */
interface GrantedSpell {
  name: string;
  source: string;
}

/**
 * What reaching `level` in `className` gives: new features, the picks it asks for, and spells it
 * grants outright. `subclass` is the one held or being picked this level; `choices` are the
 * character's featureChoices, read for Circle of the Land's land-dependent spells.
 */
export function levelGains(className: string, level: number, subclass?: string, choices?: Record<string, string[]>): {
  features: SourcedFeature[]; choices: LevelChoice[]; spells: GrantedSpell[];
} {
  const cls = CLASS_PROGRESSION[className]?.levels[level];
  const sub = findSubclass(className, subclass)?.levels[level];
  const subName = subclass ?? ""; // only read when `sub` exists, which needs a subclass
  // A class with no subclass available yet (Artificer) skips the pick rather than blocking level-up.
  const hasSubclasses = (SUBCLASSES[className] ?? []).length > 0;
  const levelChoices = [...(cls?.choices ?? []), ...(sub?.choices ?? [])].filter(c => c.kind !== "subclass" || hasSubclasses);
  const spells: GrantedSpell[] = [
    ...(cls?.spells ?? []).map(name => ({ name, source: cls?.spellSource ?? className })),
    ...(sub?.spells ?? []).map(name => ({ name, source: sub?.spellSource ?? subName })),
  ];
  if (subclass === circleOfTheLand.name && [3, 5, 7, 9].includes(level)) {
    const land = choices?.["Land"]?.[0];
    const earlier = landCircleSpells(land, level - 1);
    spells.push(...landCircleSpells(land, level).filter(s => !earlier.includes(s)).map(name => ({ name, source: subclass })));
  }
  return {
    features: [
      ...(cls?.features ?? []).map(f => ({ ...f, level, source: className })),
      ...(sub?.features ?? []).map(f => ({ ...f, level, source: subName })),
    ],
    choices: levelChoices,
    spells,
  };
}

/** Every feature from level 1 through `level` — the sheet's Features tab. Later features with the same name (Expertise, Metamagic) are listed once each. */
export function featuresUpTo(className: string, level: number, subclass?: string): SourcedFeature[] {
  return Array.from({ length: level }, (_, i) => levelGains(className, i + 1, subclass).features).flat();
}

/** Scaling table columns that change between two class levels (Rage Damage +2 → +3). `from` 0 = taking the class's first level: nothing to compare against. */
export function columnChanges(className: string, from: number, to: number): { label: string; from: string; to: string }[] {
  if (from <= 0) return [];
  return (CLASS_PROGRESSION[className]?.columns ?? [])
    .map(c => ({ label: c.label, from: String(c.values[from - 1]), to: String(c.values[to - 1]) }))
    .filter(c => c.from !== c.to);
}

/** New cantrip / spell picks going from class level `from` (0 = new class) to `to`. Wizard's spells are spellbook additions: 6 at level 1, then 2 a level. */
export function spellPicks(className: string, from: number, to: number): { cantrips: number; spells: number } {
  const p = CLASS_PROGRESSION[className];
  if (!p?.prepared) return { cantrips: 0, spells: 0 };
  const at = (col: number[] | undefined, lvl: number) => (lvl > 0 ? col?.[lvl - 1] ?? 0 : 0);
  return {
    cantrips: at(p.cantrips, to) - at(p.cantrips, from),
    spells: p.spellbook ? (to - from) * 2 + (from === 0 ? 4 : 0) : at(p.prepared, to) - at(p.prepared, from),
  };
}

/** New Eldritch Invocations going from Warlock level `from` to `to`. */
export function invocationPicks(className: string, from: number, to: number): number {
  const col = CLASS_PROGRESSION[className]?.invocations;
  return col ? (col[to - 1] ?? 0) - (from > 0 ? col[from - 1] ?? 0 : 0) : 0;
}

/** Highest spell level `className` at class level `level` can prepare — its own single-class table, even when multiclassed (2024 PHB). 0 = no spellcasting. */
export function maxSpellLevel(className: string, level: number): number {
  const table = spellSlotTable({ class: className, level, classes: [{ class: className, level }] });
  if (table.pact) return table.pact.level;
  return table.slots.reduce((max, n, i) => (n > 0 ? i + 1 : max), 0);
}

export function isSpellcaster(className: string): boolean {
  return !!CLASS_PROGRESSION[className]?.prepared;
}

/** "Level 3 Champion Fighter | Level 2 Rogue" — the sheet's class line. */
export function classLabel(character: Pick<Character, "class" | "level" | "classes">): string {
  const classes = character.classes ?? [{ class: character.class, level: character.level ?? 1 }];
  return classes.map(c => {
    const sub = findSubclass(c.class, c.subclass);
    return `Level ${c.level} ${sub ? `${sub.short} ` : ""}${c.class}`;
  }).join(" | ");
}
