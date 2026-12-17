// Class progression, feats, level-up rules and the pickable content lists — shared so the server
// validates level-ups with exactly the rules the client shows.
export type { ChoiceOption, ClassColumn, ClassFeature, ClassProgression, FeatCategory, LevelChoice, ProgressionLevel, Subclass } from "./classes/common.ts";
export {
  CLASS_FEATURES, CLASS_PROGRESSION, SUBCLASSES, classLabel, columnChanges, featuresUpTo, invocationPicks, isSpellcaster,
  levelGains, maxSpellLevel, spellcastingAbilityFor, spellClassFor, spellPicks, subclassesFor,
} from "./classProgression.ts";
export { ENERGY_RESISTANCE, ENERGY_RESISTANCE_TYPES } from "./feats.ts";
export { attacksPerAction, critThreshold, empoweredStrikeType, featureHitPoints, featurePick, featureSource, fightingStyles, hasFeature, hasFightingStyle, huntersPrey, proficientSaves, asCastBy, spellMastery, overwhelmingStrike } from "./features.ts";
export type { Feat } from "./feats.ts";
export { DC_TIERS, type Difficulty } from "./dcTiers.ts";
export { ASI_FEAT, FEATS, featAbilityCap, meetsFeatPrerequisite } from "./feats.ts";
export type { LevelUpContext, Picks, PickSection } from "./levelUp.ts";
export { ABILITIES_ID, ABILITY_NAMES, applyLevelUp, levelUpComplete, levelUpHitPoints, levelUpPicksError, levelUpSections, proficiencyBonusForLevel } from "./levelUp.ts";
export type { BackgroundFeat, FightingStyle, Invocation, Tool } from "./srd.ts";
export {
  BACKGROUNDS, HOMEBREW_BACKGROUNDS, HOMEBREW_ORIGIN_FEATS, CLASSES, CLASS_SKILLS, DIVINE_ORDERS, ELDRITCH_INVOCATIONS, FIGHTING_STYLES, MULTICLASS_PREREQS, ORIGIN_FEATS, PACT_OF_THE_TOME, PRIMAL_ORDERS, SPECIES, SPECIES_SUBSPECIES, XP_THRESHOLDS,
  invocationPrerequisiteMet, invocationPrerequisiteText, meetsMulticlassPrereq, playable, isSrdPeople, faceLineages,
  ARTISANS_TOOLS, GAMING_SETS, MUSICAL_INSTRUMENTS, TOOLS, BACKGROUND_SKILLS, BACKGROUND_TOOLS, BACKGROUND_TOOL_CHOICE, CLASS_TOOLS, CLASS_TOOL_CHOICE, FEAT_PICKS,
  fixedTools, toolProficient, ORIGIN_FEAT_DETAILS,
} from "./srd.ts";
export { EXHAUSTION_MAX, exhaustionPenalty, speedFt } from "./exhaustion.ts";
export { FOOD_ITEMS, eatFood, foodItem, foodPointsOf, foodPoints, pickFood } from "./food.ts";
export { itemRank, rankLabel, stripRankFromNames } from "./itemRank.ts";
export { ARMOR_LEGEND, armorLegend, armorLegendTier, equippedArmor, withArmorLegend } from "./armorLegend.ts";
export { SHIELD_BASH_ID, STRAPPABLE_SHIELDS, STRAPPED_CHEST_CHANCE, pickStrappedShield, strappedShield, plantedShieldId, cumbersome, equippedShield, offHandAsWielded, shieldBashFor, shieldHas, shieldSpec } from "./shields.ts";
export { armorRequirements, armorSpeedPenaltyFt, stealthDisadvantageFrom } from "./armorWear.ts";
export { WEAPON_LEGEND, refreshWeaponLegend, equippedWeapons, isMageStaff, legendTier, weaponLegend, withLegend } from "./weaponLegend.ts";
export type { WeaponMastery } from "./weaponMastery.ts";
export { WEAPON_MASTERIES, WEAPON_MASTERY_CLASSES, WEAPON_MASTERY_KEY, activeMastery, stampWeaponKind, weaponMasteryChoice, weaponMasteryOptions } from "./weaponMastery.ts";

export * from "./orbLegend.ts";
export * from "./contentSources.ts";
export * from "./srdSpells.ts";
export * from "./languages.ts";
export { RESOLVE_MAX, hasHeroicInspiration } from "./resolve.ts";
export type { SpellLookup } from "./preparation.ts";
export { gridSwaps, isAlwaysPrepared, normalizeLegacySpellbook, offSheetSpells, preparePool, preparedGrid, preparedLimit, preparingClasses, setPrepared } from "./preparation.ts";
export type { RestChoiceAnswer, RestChoiceFeature, RestChoiceTarget, RestType } from "./restChoices.ts";
export { applyRestChoices, restChoiceFeatures, restChoicesError } from "./restChoices.ts";
export * from "./spellScrolls.ts";
export * from "./crafting.ts";
export * from "./magicItemPoints.ts";
export * from "./magicItemTemplates.ts";
export * from "./potionTemplates.ts";
export * from "./poisonCoating.ts";
export * from "./magicItemEffects.ts";
export * from "./magicItemSpells.ts";
export * from "./magicItemDesign.ts";
export * from "./magicItemText.ts";
export { AURA_DEFS, aurasOf, paladinAuraFt, type AuraDef, type AuraEffect, type AuraTarget } from "./auras.ts";
export * from "./enemySkill.ts";
export { ENEMY_SKILL_CHOICE, ENEMY_SKILL_KEY } from "./classes/ranger.ts";
export * from "./attackDamage.ts";
export * from "./threat.ts";
export * from "./bossThreat.ts";
export * from "./unitPrice.ts";
