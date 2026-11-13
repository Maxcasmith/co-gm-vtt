// The character sheet's derived numbers — read by the in-game sheet (AbilitiesTab) and the printable PDF
// (pdf/characterSheetPdf.ts), so the two always agree.
import type { Character, SenseKind } from "shared";
import { characterClasses, itemBonusLines, effectiveArmorTraining, effectiveWeaponProfs, ELDRITCH_INVOCATIONS, FEATS, FIGHTING_STYLES, featuresUpTo, fixedTools, jackOfAllTrades, proficiencyBonusForLevel, RESOURCE_DEFS, resourceCurrent, resourceMax, wandCoreSkillLines } from "shared";
import { BACKGROUND_FEAT, BACKGROUND_SKILLS, CLASS_SAVING_THROWS, ORIGIN_FEAT_DETAILS, SKILLS, SPECIES_FEATURES, STAT_NAMES } from "../character-creation/srd.ts";
import { modNum } from "./helpers.tsx";

export type StatKey = keyof Character["stats"];
export const STAT_KEYS: StatKey[] = ["str", "dex", "con", "int", "wis", "cha"];

export function profBonus(character: Character): number {
  return character.proficiencyBonus ?? proficiencyBonusForLevel(character.level ?? 1);
}

export interface SaveLine { key: StatKey; name: string; proficient: boolean; bonus: number }

export function saveLines(character: Character): SaveLine[] {
  const proficientSaves = new Set<string>(CLASS_SAVING_THROWS[character.class] ?? []);
  const prof = profBonus(character);
  return STAT_KEYS.map((key, i) => {
    const name = STAT_NAMES[i]!;
    const proficient = proficientSaves.has(name);
    return { key, name, proficient, bonus: modNum(character.stats[key]) + (proficient ? prof : 0) + itemBonusLines(character, "saves").reduce((n, l) => n + l.value, 0) };
  });
}

export interface SkillLine { name: string; stat: string; statKey: StatKey; proficient: boolean; expert: boolean; bonus: number }

export function skillLines(character: Character): SkillLine[] {
  const prof = profBonus(character);
  const proficientSkills = new Set<string>([
    ...(BACKGROUND_SKILLS[character.background] ?? []),
    ...(character.skillProficiencies ?? []),
  ]);
  const expertSkills = new Set<string>(character.expertiseSkills ?? []);
  return SKILLS.map((skill) => {
    const statKey = skill.stat.toLowerCase() as StatKey;
    const proficient = proficientSkills.has(skill.name);
    const expert = proficient && expertSkills.has(skill.name);
    const bonus = modNum(character.stats[statKey]) +
      (expert ? prof * 2 : proficient ? prof : 0) +
      jackOfAllTrades({ ...character, proficiencyBonus: prof }, skill.name, proficient) +
      wandCoreSkillLines(character, skill.name).reduce((sum, l) => sum + l.value, 0);
    return { name: skill.name, stat: skill.stat, statKey, proficient, expert, bonus };
  });
}

/** 2024 PHB: a passive score is 10 + the skill's own check bonus. `skills`: skillLines(character). */
export function passiveScore(skills: SkillLine[], skill: string): number {
  return 10 + (skills.find((s) => s.name === skill)?.bonus ?? 0);
}

/** Fixed grants merged in so characters saved before tools were tracked still show theirs. */
export function toolList(character: Character): string[] {
  return [...new Set([
    ...Object.keys(fixedTools(character.class, character.background)),
    ...(character.toolProficiencies ?? []),
  ])].sort();
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Simple & Martial weapons", or "None". */
export function weaponTrainingLabel(character: Character): string {
  const profs = effectiveWeaponProfs(character);
  return profs.length ? `${profs.map(cap).join(" & ")} weapons` : "None";
}

/** "Light, Medium, Shields", or "None". */
export function armorTrainingLabel(character: Character): string {
  const training = effectiveArmorTraining(character);
  return training.length ? training.map(cap).join(", ") : "None";
}

export const SENSE_LABEL: Record<SenseKind, string> = {
  darkvision: "Darkvision",
  blindsight: "Blindsight",
  truesight: "Truesight",
  devilsSight: "Devil's Sight",
  tremorsense: "Tremorsense",
};

export function signed(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

// ── Features ──────────────────────────────────────────────────────────────────

/** The generic "Fighting Style" class feature just lists the options — once a style is picked, show that
 * style's own name/description instead of the placeholder text. */
export function resolveFeature(character: Character, f: { name: string; description: string }): { name: string; description: string } {
  if (f.name !== "Fighting Style" || !character.fightingStyle) return f;
  const style = FIGHTING_STYLES.find((s) => s.name === character.fightingStyle);
  return style ? { name: `Fighting Style: ${style.name}`, description: style.description } : f;
}

/** The RESOURCE_DEFS pool this character owns under a feature's display name (Second Wind, Rage, Lucky, ...) —
 * owned, because two classes can share a label (Channel Divinity). */
function resourceKeyForFeature(character: Character, name: string): string | undefined {
  return Object.values(RESOURCE_DEFS).find((def) => def.label === name && resourceMax(character, def.key) > 0)?.key;
}

/** "2/3" uses left of a feature's pool, or undefined when it has none. */
export function featureUses(character: Character, name: string): string | undefined {
  const key = resourceKeyForFeature(character, name);
  return key ? `${resourceCurrent(character, key)}/${resourceMax(character, key)}` : undefined;
}

/** Level-up picks recorded against a feature (Metamagic, Hunter's Prey, a second Fighting Style). */
export function featureChoices(character: Character, name: string): string[] {
  const picked = Object.entries(character.featureChoices ?? {})
    .filter(([key]) => key === name || key.startsWith(`${name} (`))
    .flatMap(([, v]) => v);
  return [...new Set(picked)];
}

export interface FeatureLine { name: string; meta?: string; description: string; uses?: string; chosen: string[] }
export interface FeatureGroup { title: string; features: FeatureLine[] }

/** Every feature group the Features tab shows, in its order — classes, feats, invocations, species, background. */
export function featureGroups(character: Character): FeatureGroup[] {
  const line = (name: string, description: string, meta?: string, usesName = name): FeatureLine => {
    const uses = featureUses(character, usesName);
    return { name, description, chosen: featureChoices(character, usesName), ...(meta ? { meta } : {}), ...(uses ? { uses } : {}) };
  };
  const groups: FeatureGroup[] = characterClasses(character).map((c) => ({
    title: `${c.subclass ? `${c.subclass} ${c.class}` : c.class} Features`,
    features: featuresUpTo(c.class, c.level, c.subclass).map((raw) => {
      const f = resolveFeature(character, raw);
      return line(f.name, f.description, `Level ${raw.level}${raw.source !== c.class ? ` ${raw.source}` : ""}`, raw.name);
    }),
  }));
  if (character.feats?.length) {
    groups.push({
      title: "Feats",
      features: character.feats.map((name) => {
        const feat = FEATS.find((f) => f.name === name) ?? FIGHTING_STYLES.find((s) => s.name === name) ?? ORIGIN_FEAT_DETAILS[name];
        return { name, description: feat?.description ?? "", chosen: [] };
      }),
    });
  }
  const invocations = ELDRITCH_INVOCATIONS.filter((inv) => character.invocations?.includes(inv.name));
  if (invocations.length) groups.push({ title: "Eldritch Invocations", features: invocations.map((inv) => ({ name: inv.name, description: inv.description, chosen: [] })) });
  // Human gets a bonus Origin feat on top of the one from their background — see AttributesTab.tsx.
  const originFeat = character.species === "Human" && character.speciesOriginFeat ? ORIGIN_FEAT_DETAILS[character.speciesOriginFeat] : undefined;
  const speciesTraits = SPECIES_FEATURES[character.species] ?? [];
  if (speciesTraits.length || originFeat) {
    groups.push({
      title: `${character.species} Traits`,
      features: [...speciesTraits.map((f) => line(f.name, f.description)), ...(originFeat ? [line(originFeat.name, originFeat.description)] : [])],
    });
  }
  const bgFeatName = BACKGROUND_FEAT[character.background];
  const bgFeat = bgFeatName ? ORIGIN_FEAT_DETAILS[bgFeatName] : undefined;
  const bgSkills = BACKGROUND_SKILLS[character.background] ?? [];
  if (bgFeat || bgSkills.length) {
    groups.push({
      title: `${character.background} Background`,
      features: [
        ...(bgFeat ? [line(bgFeat.name, bgFeat.description)] : []),
        ...(bgSkills.length ? [{ name: "Skill Proficiencies", description: bgSkills.join(", "), chosen: [] }] : []),
      ],
    });
  }
  return groups;
}
