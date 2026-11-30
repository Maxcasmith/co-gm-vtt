import type { AbilityKey, ActiveCondition, Character, CharacterStats, CombatRollEvent, EffectSpec, HookSpec, RollBreakdown, RollModifier } from 'shared';
import { BACKGROUND_SKILLS, hasFeature, hasOriginFeat, itemBonusLines, statMod, classLevel, jackOfAllTrades, proficientSaves, SKILL_ABILITY, speciesSaveAdvantage, wandCoreSkillLines, stealthDisadvantageFrom } from 'shared';
import { failsSaveOutright, restrictionsOf } from '../conditions/restrictions.ts';
import { getCharacter } from '../../storage.ts';
import { fightOf, toFight, getStateEngine, STAT_FULL } from '../../state.ts';
import { rollD20, withModifiers, keptDie, exhaustionLine, adv, dis, reconcile } from '@/combat/dice.ts';
import { conditionModeSources } from '../conditions/rollModeFor.ts';
import { hookSaveModeSources, hookCheckModeSources } from '../stateEngine/attackModeSources.ts';
import { rollAndConsumeRollMods, type RollModifierHook } from '../stateEngine/hooks/RollModifierHook.ts';
import type { StateEngine } from '../stateEngine/StateEngine.ts';
import type { IllusionTagHook } from '../stateEngine/hooks/IllusionTagHook.ts';
import { legendaryResists } from '../legendary.ts';
import { isRaging } from '@/combat/stateEngine/passiveClassHooks.ts';
import { runRoll } from './rollPipeline.ts';
import { auraCheckLines, auraSaveLines } from '@/combat/runtime/auras.ts';
import { findSpell } from '../../routes/spells.ts';

const PHYSICAL_DAMAGE = ['bludgeoning', 'piercing', 'slashing'];

/**
 * Magic for Spellbreaker (homebrew): a catalogue spell by name, anything dealing non-physical damage (an enemy's Fire
 * blast), or an effect with no damage at all (a curse-style debuff). Bludgeoning/piercing/slashing alone is not.
 */
export function isMagicalEffect(name: string, damageType: string | undefined): boolean {
  return !!findSpell(name) || !PHYSICAL_DAMAGE.includes(damageType?.toLowerCase() ?? '');
}

/** Spellbreaker (homebrew Origin feat, Witch Hunter): +1 to saving throws against spells and magical effects. */
export function spellbreakerLines(char: Character | undefined, vsMagic: boolean): RollModifier[] {
  return vsMagic && char && hasOriginFeat(char, 'Spellbreaker') ? [{ label: 'Spellbreaker', value: 1 }] : [];
}

function abilityLine(stats: CharacterStats, ability: AbilityKey): RollModifier {
  return { label: STAT_FULL[ability.toUpperCase()] ?? ability.toUpperCase(), value: statMod(stats[ability]) };
}

/**
 * Every term summed into a saving throw, one labeled line each — the single source both the
 * exploration roll:save and every mid-combat save read from. Bless/Bane apply to every save
 * (kind 'rollModifier'); Mind Sliver's save-only penalty registers separately (kind
 * 'rollModifierSaveOnly', see registerSpellHooks) so it's never also read at an attack roll.
 * A creature (no character sheet) rolls its flat ability mod plus any dice.
 */
export function saveModifiers(engine: StateEngine, ownerId: string, stats: CharacterStats, char: Character | undefined, ability: AbilityKey): RollModifier[] {
  const lines = [abilityLine(stats, ability)];
  if (char && proficientSaves(char).includes(ability)) lines.push({ label: 'Proficiency', value: char.proficiencyBonus ?? 2 });
  const hooks = ([...engine.getHooksOwnedBy(ownerId, 'rollModifier'), ...engine.getHooksOwnedBy(ownerId, 'rollModifierSaveOnly')] as RollModifierHook[])
    .filter(h => !h.saveAbility || h.saveAbility === ability); // Slow: Dex saves only
  return [...lines, ...(char ? itemBonusLines(char, 'saves') : []), ...exhaustionLine(char), ...rollAndConsumeRollMods(engine, hooks)];
}

/**
 * Every term summed into an ability check, one labeled line each — shared by the exploration
 * roll:check and rollSkillCheck so they can't drift apart. Expertise is its own line (2024 PHB:
 * it doubles the Proficiency Bonus). Dice: Guidance ('rollModifierCheck') only for the one skill
 * it was cast on; of the unscoped 'rollModifier' dice only the one-shot ones (consumeOnUse —
 * Bardic Inspiration, "any d20 Test") — Bless/Bane and enemy buff dice cover attacks and saves only.
 */
/** Proficient in a skill — from the sheet or the background. */
export function proficientIn(char: Character, skill: string): boolean {
  return char.skillProficiencies.includes(skill) || (BACKGROUND_SKILLS[char.background] ?? []).includes(skill);
}

export function checkModifiers(engine: StateEngine, ownerId: string, stats: CharacterStats, char: Character | undefined, ability: AbilityKey, skill?: string): RollModifier[] {
  const lines = [abilityLine(stats, ability)];
  const proficient = !!char && !!skill && proficientIn(char, skill);
  if (proficient) {
    const pb = char.proficiencyBonus ?? 2;
    lines.push({ label: 'Proficiency', value: pb });
    if (char.expertiseSkills?.includes(skill)) lines.push({ label: 'Expertise', value: pb });
  }
  const jack = char ? jackOfAllTrades(char, skill, proficient) : 0;
  if (jack) lines.push({ label: 'Jack of All Trades', value: jack });
  const guidance = skill ? (engine.getHooksOwnedBy(ownerId, 'rollModifierCheck') as RollModifierHook[]).filter(h => h.skill === skill) : [];
  const anyD20Test = (engine.getHooksOwnedBy(ownerId, 'rollModifier') as RollModifierHook[]).filter(h => h.consumeOnUse);
  return [...lines, ...(char ? wandCoreSkillLines(char, skill) : []), ...exhaustionLine(char), ...rollAndConsumeRollMods(engine, [...guidance, ...anyD20Test])];
}

/** Rolls a d20 save for a known roller — the exploration roll:save and rollSavingThrow share it. */
/**
 * `againstConditions` — the conditions this save avoids or ends (see effectConditions), so species
 * traits like Fey Ancestry/Brave/Dwarven Resilience can grant Advantage (speciesSaveAdvantage).
 * Concentration saves pass ['Concentrating'] (the condition kept, not avoided) for Eldritch Mind.
 * `extraModifiers` — situational terms the caller knows and the target's own state doesn't (Half Cover's +2 on a Dex save).
 */
export function rollSave(engine: StateEngine, ownerId: string, stats: CharacterStats, holder: { conditions?: ActiveCondition[] | undefined }, char: Character | undefined, ability: AbilityKey, extraSources: Parameters<typeof rollD20>[0] = [], againstConditions: readonly string[] = [], extraModifiers: RollModifier[] = []): RollBreakdown {
  const speciesTrait = char && speciesSaveAdvantage(char, ability, againstConditions);
  const eldritchMind = ability === 'con' && againstConditions.includes('Concentrating') && char?.invocations?.includes('Eldritch Mind');
  // Barbarian 2 Danger Sense: Advantage on Dexterity saves unless Incapacitated (Stunned, Paralyzed, ... included).
  const dangerSense = ability === 'dex' && !!char && classLevel(char, 'Barbarian') >= 2 && !restrictionsOf(holder.conditions).noActions;
  return indomitableMight(withModifiers(rollD20([...conditionModeSources(holder, 'save', ability), ...hookSaveModeSources(engine, ownerId, ability, againstConditions), ...extraSources, speciesTrait && { label: speciesTrait, sign: 1 }, eldritchMind && { label: 'Eldritch Mind', sign: 1 }, dangerSense && { label: 'Danger Sense', sign: 1 }], char), [...saveModifiers(engine, ownerId, stats, char, ability), ...extraModifiers]), stats, char, ability);
}

/** Barbarian 18 Indomitable Might: a Strength check or saving throw totalling less than the Strength score uses the score. */
function indomitableMight(rolled: RollBreakdown, stats: CharacterStats, char: Character | undefined, ability: AbilityKey): RollBreakdown {
  if (ability !== 'str' || !char || !hasFeature(char, 'Indomitable Might') || rolled.total >= stats.str) return rolled;
  return { ...rolled, modifiers: [...rolled.modifiers, { label: 'Indomitable Might', value: stats.str - rolled.total }], total: stats.str };
}

/** Every condition a save-gated effect/hook set would apply — what that save is "against". */
export function effectConditions(effects: EffectSpec[] | undefined, hooks?: HookSpec[] | undefined): string[] {
  return [
    ...(effects ?? []).flatMap(e => (e.type === 'condition' && e.condition ? [e.condition] : [])),
    ...(hooks ?? []).flatMap(h => h.conditionNames ?? (h.conditionName ? [h.conditionName] : [])),
  ];
}

/** Barbarian 3 Primal Knowledge: while raging, these skills can be rolled as Strength checks — taken when Strength is the better modifier. */
const PRIMAL_KNOWLEDGE_SKILLS = ['Acrobatics', 'Intimidation', 'Perception', 'Stealth', 'Survival'];
function primalKnowledgeAbility(engine: StateEngine, ownerId: string, stats: CharacterStats, char: Character | undefined, ability: AbilityKey, skill: string | undefined): AbilityKey {
  if (!char || !skill || !PRIMAL_KNOWLEDGE_SKILLS.includes(skill) || !hasFeature(char, 'Primal Knowledge') || !isRaging(engine, ownerId)) return ability;
  return statMod(stats.str) >= statMod(stats[ability]) ? 'str' : ability;
}

/** Rolls a d20 ability/skill check for a known roller — the exploration roll:check and rollSkillCheck share it. */
/** `extraModifiers` — terms the caller knows and the roller's own state doesn't (an aura's: auraCheckLines). */
export function rollCheck(engine: StateEngine, ownerId: string, stats: CharacterStats, holder: { conditions?: ActiveCondition[] | undefined }, char: Character | undefined, ability: AbilityKey, skill?: string, extraSources: Parameters<typeof rollD20>[0] = [], extraModifiers: RollModifier[] = []): RollBreakdown {
  ability = primalKnowledgeAbility(engine, ownerId, stats, char, ability, skill);
  // Champion 3 Remarkable Athlete: Advantage on Strength (Athletics) checks.
  const athlete = skill === 'Athletics' && !!char && hasFeature(char, 'Remarkable Athlete') && adv('Remarkable Athlete');
  // Armor (or a shield) with Stealth Disadvantage.
  const noisy = skill === 'Stealth' && char ? stealthDisadvantageFrom(char) : undefined;
  const rolled = withModifiers(rollD20([...conditionModeSources(holder, 'check', ability), ...hookCheckModeSources(engine, ownerId, ability), ...extraSources, athlete, noisy && dis(noisy.name)], char), [...checkModifiers(engine, ownerId, stats, char, ability, skill), ...extraModifiers]);
  // Rogue 7 Reliable Talent: a d20 of 9 or lower on a check with a proficient skill counts as a 10.
  const d20 = keptDie(rolled);
  // Glibness: a Charisma check's d20 counts as 15 at least.
  const floor = Math.max(!!char && !!skill && proficientIn(char, skill) && hasFeature(char, 'Reliable Talent') ? 10 : 0, ability === 'cha' && engine.hasHookOwnedBy(ownerId, 'glibness') ? 15 : 0);
  return indomitableMight(d20 < floor ? reconcile(rolled, floor, rolled.total - d20) : rolled, stats, char, ability);
}

/**
 * Rolls a saving throw for targetId (player or creature) against a fixed DC — the piece shared
 * by concentration checks and any other "target rolls a save mid-combat" mechanic (Searing
 * Smite's Burning re-saving each turn to end early). No stats found (untracked participant)
 * auto-succeeds rather than crashing; that should not happen for anyone actually in the fight.
 */
export async function rollSavingThrow(
  cid: string, targetId: string, ability: AbilityKey, dc: number, againstConditions: readonly string[] = [],
  extraSources: Parameters<typeof rollD20>[0] = [],
  /** The save is against a spell or magical effect (isMagicalEffect) — Spellbreaker's +1. */
  vsMagic = false,
): Promise<{ saved: boolean; roll: number; bonus: number; total: number; breakdown: RollBreakdown | undefined }> {
  const participant = fightOf(cid, targetId)?.findParticipant(targetId);
  const creature = participant?.creature;
  const char = creature ? undefined : (await getCharacter(cid, participant?.id ?? targetId)) ?? undefined;
  const stats = creature?.stats ?? char?.stats;
  if (!stats) return { saved: true, roll: 0, bonus: 0, total: 0, breakdown: undefined };

  // A boss weak to a condition (dungeon/bossKit.ts) saves against it with Disadvantage.
  const weakness = creature?.weakness;
  const weak = weakness?.kind === 'condition' && againstConditions.includes(weakness.condition) ? [dis(`Weak to ${weakness.condition}`)] : [];
  const aura = await auraSaveLines(cid, targetId, ability);
  const { breakdown } = await runRoll(cid, { rollerId: targetId, rollerName: participant?.name ?? char?.name ?? targetId, kind: 'save', label: `${STAT_FULL[ability.toUpperCase()] ?? ability} save`, ability, dcs: [dc] },
    () => rollSave(getStateEngine(cid), targetId, stats, creature ?? char ?? {}, char, ability, [...extraSources, ...weak], againstConditions, [...aura, ...spellbreakerLines(char, vsMagic)]));
  const roll = keptDie(breakdown);
  // Paralyzed, Petrified, Stunned, Unconscious: a Strength or Dexterity save fails outright (the roll still shows). A boss
  // may still turn a failed save that would lay a condition into a success (combat/legendary.ts).
  const outright = failsSaveOutright((creature ?? char)?.conditions, ability);
  const saved = (!outright && breakdown.total >= dc) || await legendaryResists(cid, creature, againstConditions.length > 0);
  return { saved, roll, bonus: breakdown.total - roll, total: breakdown.total, breakdown };
}

/**
 * Rolls a skill check (Athletics, Perception, ...) for targetId against a fixed DC — the ability
 * check counterpart to rollSavingThrow, for anything a player attempts on their own initiative
 * rather than something rolled in response to an effect (Ensnaring Strike/Entangle's "make a
 * Strength (Athletics) check to escape"). A creature (no character sheet, no skillProficiencies)
 * rolls flat ability mod, same fallback rollSavingThrow uses for class-save proficiency.
 */
export async function rollSkillCheck(
  cid: string, targetId: string, skill: string, dc: number, extraSources: Parameters<typeof rollD20>[0] = [],
): Promise<{ succeeded: boolean; roll: number; bonus: number; total: number; breakdown: RollBreakdown | undefined }> {
  const ability = SKILL_ABILITY[skill];
  if (!ability) return { succeeded: true, roll: 0, bonus: 0, total: 0, breakdown: undefined };

  const participant = fightOf(cid, targetId)?.findParticipant(targetId);
  const creature = participant?.creature;
  const char = creature ? undefined : (await getCharacter(cid, participant?.id ?? targetId)) ?? undefined;
  const stats = creature?.stats ?? char?.stats;
  if (!stats) return { succeeded: true, roll: 0, bonus: 0, total: 0, breakdown: undefined };

  const aura = await auraCheckLines(cid, targetId, skill); // Pass without Trace's +10 Stealth
  // Through the roll stages (rollPipeline.ts) — where Tactical Mind and the like see it against its DC.
  const { breakdown } = await runRoll(cid, { rollerId: targetId, rollerName: participant?.name ?? char?.name ?? targetId, kind: 'check', label: skill, skill, ability, dcs: [dc] },
    () => rollCheck(getStateEngine(cid), targetId, stats, creature ?? char ?? {}, char, ability, skill, extraSources, aura));
  const roll = keptDie(breakdown);
  return { succeeded: breakdown.total >= dc, roll, bonus: breakdown.total - roll, total: breakdown.total, breakdown };
}

/**
 * Puts a roll that has no card of its own (concentration, Sanctuary, trap and end-of-effect
 * saves, escape checks) into the Combat Log of the fight `actorId` is in. A save that had nothing
 * to roll with (auto-success, no breakdown) is skipped rather than shown as a fake roll.
 */
export function emitCombatRoll(cid: string, actorId: string, data: Omit<CombatRollEvent, 'breakdown'> & { breakdown: RollBreakdown | undefined }): void {
  const encounter = fightOf(cid, actorId);
  const { breakdown } = data;
  if (!encounter || !breakdown) return;
  toFight(encounter).emit('combat:roll', { ...data, breakdown });
}

/**
 * Rolls Investigation for investigatorId against every illusionTag hook targetId carries
 * (Disguise Self's "Disguised") — each tag's own DC is the caster's spell save DC, frozen at
 * cast time. Doesn't touch the tag either way: seeing through an illusion is knowledge specific
 * to the investigator, not something that ends the spell for anyone else (RAW), so the hook
 * stays registered and a second creature can still fail against the exact same disguise.
 */
export async function investigateIllusion(
  cid: string, targetId: string, investigatorId: string,
): Promise<{ tagName: string; succeeded: boolean; roll: number; bonus: number; total: number; dc: number; breakdown: RollBreakdown | undefined }[]> {
  const tags = getStateEngine(cid).getHooksOwnedBy(targetId, 'illusionTag') as IllusionTagHook[];
  const results = [];
  for (const tag of tags) {
    const result = await rollSkillCheck(cid, investigatorId, 'Investigation', tag.dc);
    results.push({ tagName: tag.tagName, dc: tag.dc, ...result });
  }
  return results;
}

