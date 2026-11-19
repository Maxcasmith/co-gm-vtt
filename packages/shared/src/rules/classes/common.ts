import type { SourceId } from "../contentSources.ts";
// Shape of the 2024 PHB class tables (classProgression.ts assembles one per class from this folder).
// Descriptions summarise each feature; mechanics live elsewhere and are wired class by class.

export interface ClassFeature {
  name: string;
  description: string;
}

/** An option in a pick; `then` is a follow-up pick it unlocks (Blessed Warrior's two Cleric cantrips). */
export interface ChoiceOption extends ClassFeature {
  then?: LevelChoice;
  /** Listed but not pickable yet (an invocation's unmet prerequisite). */
  disabledReason?: string;
  /** Heading it's listed under (a feat's category) — the level-up picker shows one collapsible group per heading. */
  group?: string;
}

export type FeatCategory = "origin" | "general" | "fightingStyle" | "epicBoon";

/** A pick a level asks for. The level-up screen renders one section per choice and blocks Confirm until each is made. */
export type LevelChoice =
  | { kind: "subclass" }
  /** Ability Score Improvement or Epic Boon — a feat from these categories (Ability Score Improvement is itself a General feat). */
  | { kind: "feat"; categories: FeatCategory[] }
  /** A Fighting Style feat, stored in `fightingStyle` if empty else featureChoices[key]. `extra` adds class-only options (Blessed Warrior). */
  | { kind: "fightingStyle"; key: string; extra?: ChoiceOption[] }
  /** Expertise in `count` skills you're proficient in — optionally only from `skills` (Wizard's Scholar). */
  | { kind: "expertise"; count: number; skills?: string[] }
  /** `count` new languages, any the character doesn't know (Ranger's Deft Explorer). */
  | { kind: "language"; count: number }
  /** Proficiency in `count` new skills — from `skills`, or any skill when empty. */
  | { kind: "skill"; count: number; skills: string[] }
  /** Pick `count` of `options`, stored in featureChoices[key] (Metamagic, Hunter's Prey, ...). */
  /** `source`: offered only while that content source is on (a homebrew opt-in like Hunter's Enemy Skill). */
  | { kind: "option"; key: string; label: string; count: number; options: ChoiceOption[]; source?: SourceId }
  /**
   * Pick `count` spells of exactly `spellLevel` (or "castable": a cantrip or any level the class can
   * prepare) from the class list, or from `fromClasses`, stored in featureChoices[key]. With
   * `prepare` they're also added to `spells` under `key` as their source (Mystic Arcanum casts from
   * its own once-per-Long-Rest pool; Magical Discoveries are always prepared).
   */
  | { kind: "spell"; key: string; label: string; count: number; spellLevel: number | "castable"; prepare?: boolean; fromClasses?: string[]; school?: string;
      /** "castable" from this level up, not cantrips (Evocation Savant: level 1+). */
      minLevel?: number;
      /** Picks go into the Wizard's spellbook for free, not straight into the prepared spells (Evocation Savant). */
      toSpellbook?: boolean;
      /** Only spells with a casting time of an action (Spell Mastery). */
      actionOnly?: boolean };

export interface ProgressionLevel {
  features: ClassFeature[];
  choices?: LevelChoice[];
  /** Always-prepared spells gained at this level (subclass spell lists) — never count against the prepared total. */
  spells?: string[];
  /** spellSources label for `spells` — defaults to the subclass (or class) name. A label matching a RESOURCE_DEFS pool (Paladin's Smite) makes that pool its free cast (freeCastKeyForSpell). */
  spellSource?: string;
}

/** One scaling column of a class table (Rage Damage, Martial Arts, ...) — 20 values, index 0 = level 1. */
export interface ClassColumn {
  label: string;
  values: (string | number)[];
}

export interface ClassProgression {
  levels: Record<number, ProgressionLevel>;
  columns?: ClassColumn[];
  /** Cantrips known per class level (index 0 = level 1). */
  cantrips?: number[];
  /** Prepared spells per class level — the size of the class's prepared grid (rules/preparation.ts). */
  prepared?: number[];
  /** Wizard: learned spells come from the spellbook (6 at level 1, +2 per level), not the Prepared column. */
  spellbook?: boolean;
  /** Warlock: Eldritch Invocations known per level. */
  invocations?: number[];
}

export interface Subclass {
  name: string;
  /** How the sheet's class line names it — "Level 3 Berserker Barbarian". */
  short: string;
  class: string;
  /** Where it comes from — SRD 5.2.1 (CC-BY-4.0) or a book; pickers offer enabled sources only (subclassesFor). */
  source: SourceId;
  description: string;
  levels: Record<number, ProgressionLevel>;
}

/** Expands "4 (1-3), 5 (4-9)" style table runs into a 20-long column: [[value, fromLevel], ...]. */
export function steps<T>(...runs: [T, number][]): T[] {
  return Array.from({ length: 20 }, (_, i) => {
    let value = runs[0]![0];
    for (const [v, from] of runs) if (i + 1 >= from) value = v;
    return value;
  });
}

export const ASI_LEVEL: ProgressionLevel = {
  features: [{
    name: "Ability Score Improvement",
    description: "You gain the Ability Score Improvement feat or another feat of your choice for which you qualify — a General feat, an Origin feat, or (with the Fighting Style feature) a Fighting Style feat.",
  }],
  choices: [{ kind: "feat", categories: ["general"] }],
};

export const EPIC_BOON_LEVEL: ProgressionLevel = {
  features: [{
    name: "Epic Boon",
    description: "You gain an Epic Boon feat or another feat of your choice for which you qualify.",
  }],
  choices: [{ kind: "feat", categories: ["epicBoon", "general"] }],
};

/** The "<Class> Subclass" feature at level 3, and the feature slot each later subclass level fills in. */
export function subclassLevel(className: string): ProgressionLevel {
  return {
    features: [{ name: `${className} Subclass`, description: `You choose a ${className} subclass. You gain its features at this level and later ones.` }],
    choices: [{ kind: "subclass" }],
  };
}

/** 2024 PHB full-caster Prepared Spells column (Bard, Cleric, Druid). */
export const FULL_CASTER_PREPARED = [4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 17, 18, 18, 19, 20, 21, 22];
/** 2024 PHB half-caster Prepared Spells column (Paladin, Ranger). */
export const HALF_CASTER_PREPARED = [2, 3, 4, 5, 6, 6, 7, 7, 9, 9, 10, 10, 11, 11, 12, 12, 14, 14, 15, 15];
