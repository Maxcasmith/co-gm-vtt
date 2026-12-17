import type { Character } from "../types/character.ts";
import type { EnemyMove, EnemySkill, EnemyStatBlock } from "../types/combat.ts";
import { attackDamages, attackDamageText } from "./attackDamage.ts";
import type { Spell } from "../types/spells.ts";
import { characterClasses, classLevel, statMod } from "../types/character.ts";
import { levelGains } from "./classProgression.ts";
import { ENEMY_SKILL_KEY } from "./classes/ranger.ts";
import { proficiencyBonusForLevel } from "./levelUp.ts";

// Homebrew Hunter Hunter's Echo (Ranger Hunter 3, opt-in, Homebrew source — ranger.ts ENEMY_SKILL_CHOICE). Study a creature to
// learn a move it has used this fight; Favored Enemy then casts it (featureSpellFor). Slots = Proficiency Bonus.

/** One id per move of a creature: its attack's name, or its action's id. */
export const enemyMoveId = (move: EnemyMove): string => (move.kind === "attack" ? `attack:${move.name}` : `action:${move.id}`);

/** Every move a creature has that Hunter's Echo can learn — its attacks and its actions bar summons. Not a familiar's
 * reaction attack, nor a boss's legendary, lair or battlefield actions (they aren't its own stat-block moves). */
export function learnableMoves(block: Pick<EnemyStatBlock, "attacks" | "actions">): EnemyMove[] {
  return [
    ...block.attacks.map(a => ({ kind: "attack" as const, ...a })),
    ...(block.actions ?? []).filter((a): a is Exclude<typeof a, { kind: "summon" }> => a.kind !== "summon"),
  ];
}

/** Whether the character holds the Hunter's Echo choice (a Hunter of 3+, by its level table) and switched it on. */
export function hasEnemySkill(character: Pick<Character, "class" | "level" | "classes" | "featureChoices">): boolean {
  if (!character.featureChoices?.[ENEMY_SKILL_KEY]?.includes("Enable")) return false;
  return characterClasses(character).some(c => Array.from({ length: c.level }, (_, i) => levelGains(c.class, i + 1, c.subclass).choices)
    .flat().some(ch => ch.kind === "option" && ch.key === ENEMY_SKILL_KEY));
}

/** Slots for learned moves: the Proficiency Bonus, 0 without the feature. */
export function enemySkillSlots(character: Pick<Character, "class" | "level" | "classes" | "featureChoices">): number {
  return hasEnemySkill(character) ? proficiencyBonusForLevel(character.level ?? 1) : 0;
}

/** A move's Study DC: 8 + the Ranger's Proficiency Bonus + the creature's CR (under 1 counts as 0), +2 for a non-attack action or one that recharges. */
export function studyDc(cr: number, move: EnemyMove, characterLevel: number): number {
  const special = move.kind !== "attack" || ("recharge" in move && !!move.recharge);
  return 8 + proficiencyBonusForLevel(characterLevel) + (cr < 1 ? 0 : Math.ceil(cr)) + (special ? 2 : 0);
}

/** The Study roll's bonus: Intelligence modifier + half the Ranger level, rounded down. */
export function studyBonus(character: Pick<Character, "class" | "level" | "classes" | "stats">): number {
  return statMod(character.stats.int) + Math.floor(classLevel(character, "Ranger") / 2);
}

/** Chance a d20 + `bonus` meets `dc`, shown before the roll — kept between 5% and 95%. */
export function studyChance(dc: number, bonus: number): number {
  return Math.min(0.95, Math.max(0.05, (21 - (dc - bonus)) / 20));
}

/**
 * The learned list after learning `skill`: refused (null) when it's already known, or every slot is full and no `replaceId`
 * says which learned move gives way.
 */
export function learnEnemySkill(known: EnemySkill[], skill: EnemySkill, slots: number, replaceId?: string): EnemySkill[] | null {
  if (known.some(k => k.id === skill.id && k.from === skill.from)) return null;
  if (known.length < slots) return [...known, skill];
  if (!replaceId || !known.some(k => k.id === replaceId)) return null;
  return known.map(k => (k.id === replaceId ? skill : k));
}

/** One line on what a move does — the Study sidebar and the Favored Enemy picker show it. */
export function enemyMoveSummary(move: EnemyMove): string {
  const type = (t: string | undefined) => (t ? ` ${t}` : "");
  switch (move.kind) {
    case "attack": return `Attack · ${move.extra ? attackDamageText(move) : `${move.damage}${type(move.damageType)}`} · ${move.range ?? 5} ft`;
    case "aoe": return `${move.radius} ft area within ${move.range} ft · ${move.damage}${type(move.damageType)}${move.saveAbility ? ` · ${move.saveAbility.toUpperCase()} save` : ""}`;
    case "heal": return `Heal ${move.healFormula} · ${move.range} ft`;
    case "buff": return `Buff ${move.durationRounds} rounds${move.rollBonusDie ? ` · +1d${move.rollBonusDie} to rolls` : ""}${move.acBonus ? ` · +${move.acBonus} AC` : ""} · ${move.range} ft`;
    case "debuff": return `Debuff ${move.durationRounds} rounds${move.rollPenaltyDie ? ` · −1d${move.rollPenaltyDie} to rolls` : ""}${move.acPenalty ? ` · −${move.acPenalty} AC` : ""}${move.saveAbility ? ` · ${move.saveAbility.toUpperCase()} save` : ""} · ${move.range} ft`;
  }
}

/** A move a Study can try, as the sidebar lists it. */
export interface StudyOption { id: string; name: string; summary: string; dc: number; chance: number; known: boolean }

/** Learned moves cast as feature spells named with this prefix — featureSpellFor builds them off the caster's enemySkills. */
export const ENEMY_SKILL_SPELL_PREFIX = "Hunter's Echo: ";
export const enemySkillSpellName = (skill: Pick<EnemySkill, "name" | "from">): string => `${ENEMY_SKILL_SPELL_PREFIX}${skill.name} (${skill.from})`;

/**
 * A learned move as the spell Favored Enemy casts: a Magic action keeping the creature's damage, area and range, with the
 * Ranger's own spell attack bonus and save DC (the cast pipeline reads them off the feature's Wisdom). Heals, buffs and
 * debuffs keep their own numbers; a debuff with no save of its own lands automatically.
 */
export function enemySkillSpell(skill: EnemySkill): Spell {
  const m = skill.move;
  const text = `Hunter's Echo — the ${skill.from}'s ${skill.name}. ${enemyMoveSummary(m)}. Costs a Favored Enemy use.`;
  const base = {
    name: enemySkillSpellName(skill), source: "Hunter's Echo", level: 0, levelLabel: "Cantrip", castingTime: "Action", duration: "Instantaneous",
    school: "Evocation", components: "", classes: [], atHigherLevels: "", isRitual: false, text,
  };
  const dice = (formula: string) => ({ mode: "cantrip" as const, base: formula, tiers: [] });
  const rounds = (n: number) => ({ until: "rounds" as const, rounds: n });
  switch (m.kind) {
    case "attack": {
      const reach = m.range ?? 5;
      return { ...base, range: `${reach} feet`, combat: {
        resolution: "attack", attackType: reach > 5 ? "ranged" : "melee", targetsMin: 1, targetsMax: 1, excludesCaster: true,
        onHit: attackDamages(m).map(d => ({ type: "damage" as const, ...(d.damageType ? { damageType: d.damageType } : {}), scaling: dice(d.damage) })),
      } };
    }
    case "aoe":
      return { ...base, range: `${m.range} feet`, combat: {
        resolution: "save", save: { ability: m.saveAbility ?? "dex", halfOnSave: true }, area: { shape: "sphere", size: m.radius, origin: "point" },
        onHit: [{ type: "damage", ...(m.damageType ? { damageType: m.damageType } : {}), scaling: dice(m.damage) }],
      } };
    case "heal":
      return { ...base, range: `${m.range} feet`, combat: { resolution: "none", targetsMin: 1, targetsMax: 1, onHit: [{ type: "heal", scaling: dice(m.healFormula) }] } };
    case "buff":
      return { ...base, range: `${m.range} feet`, duration: `${m.durationRounds} rounds`, combat: {
        resolution: "none", targetsMin: 1, targetsMax: 1, hooks: [
          ...(m.rollBonusDie ? [{ type: "rollModifier" as const, dieSize: m.rollBonusDie, sign: 1 as const, duration: rounds(m.durationRounds) }] : []),
          ...(m.acBonus ? [{ type: "acModifier" as const, value: m.acBonus, duration: rounds(m.durationRounds) }] : []),
        ],
      } };
    case "debuff":
      return { ...base, range: `${m.range} feet`, duration: `${m.durationRounds} rounds`, combat: {
        ...(m.saveAbility ? { resolution: "save" as const, save: { ability: m.saveAbility, halfOnSave: false } } : { resolution: "none" as const, autoHit: true }),
        targetsMin: 1, targetsMax: 1, excludesCaster: true, hooks: [
          ...(m.rollPenaltyDie ? [{ type: "rollModifier" as const, dieSize: m.rollPenaltyDie, sign: -1 as const, duration: rounds(m.durationRounds), ...(m.saveAbility ? {} : { onTarget: true }) }] : []),
          ...(m.acPenalty ? [{ type: "acModifier" as const, value: -m.acPenalty, duration: rounds(m.durationRounds), ...(m.saveAbility ? {} : { onTarget: true }) }] : []),
        ],
      } };
  }
}
