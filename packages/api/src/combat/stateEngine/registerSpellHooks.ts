import type { HookSpec, CreatureType, AbilityKey } from 'shared';
import type { DamageContext } from 'shared';
import { withinFt } from '@/combat/runtime/proximity.ts';
import { MagicAuraHook } from '@/combat/runtime/magicAura.ts';
import { MirrorImageHook } from '@/combat/stateEngine/hooks/MirrorImageHook.ts';
import { ForcedDodgeHook } from '@/combat/stateEngine/hooks/ForcedDodgeHook.ts';
import { ExtraActionHook } from '@/combat/stateEngine/hooks/ExtraActionHook.ts';
import { DeathWardHook } from '@/combat/stateEngine/hooks/DeathWardHook.ts';
import { ConfusionHook } from '@/combat/stateEngine/hooks/ConfusionHook.ts';
import { levitate } from '@/combat/runtime/levitate.ts';
import { OutgoingDamagePenaltyHook } from '@/combat/stateEngine/hooks/OutgoingDamagePenaltyHook.ts';
import { CREATURE_TYPES } from 'shared';
import { effectApplies, resolveSpellDamageDice, wandCorePerk } from 'shared';
import { findSpell } from '@/routes/spells.ts';
import { getCharacter } from '@/storage.ts';
import type { Hook } from './Hook.ts';
import type { StateEngine } from './StateEngine.ts';
import { AcModifierHook } from './hooks/AcModifierHook.ts';
import { AcOverrideHook } from './hooks/AcOverrideHook.ts';
import { RecurringDamageHook } from './hooks/RecurringDamageHook.ts';
import { OnHitBonusDamageHook } from './hooks/OnHitBonusDamageHook.ts';
import { DamageResistanceHook } from './hooks/DamageResistanceHook.ts';
import { ExpiryHook, RoundExpiryHook, GameTimeExpiryHook, EndOfOwnerTurnExpiryHook, type ConditionClear } from './hooks/ExpiryHook.ts';
import { GrantAdvantageHook } from './hooks/GrantAdvantageHook.ts';
import { RetaliationDamageHook } from './hooks/RetaliationDamageHook.ts';
import { AttackerDisadvantageHook } from './hooks/AttackerDisadvantageHook.ts';
import { SanctuaryWardHook } from './hooks/SanctuaryWardHook.ts';
import { HealingBlockHook } from './hooks/HealingBlockHook.ts';
import { CastMarkerHook } from './hooks/CastMarkerHook.ts';
import { SpeedModifierHook } from './hooks/SpeedModifierHook.ts';
import { LinkedActionEconomyHook } from './hooks/LinkedActionEconomyHook.ts';
import { ReactionLockHook } from './hooks/ReactionLockHook.ts';
import { ActionUnlockHook } from './hooks/ActionUnlockHook.ts';
import { ProvokeImmunityHook } from './hooks/ProvokeImmunityHook.ts';
import { RollModifierHook } from './hooks/RollModifierHook.ts';
import { ConditionImmunityHook } from './hooks/ConditionImmunityHook.ts';
import { IllusionTagHook } from './hooks/IllusionTagHook.ts';
import { MovementDamageHook } from './hooks/MovementDamageHook.ts';
import { IlluminationSourceHook } from './hooks/IlluminationSourceHook.ts';
import { WeaponAttackOverrideHook } from './hooks/WeaponAttackOverrideHook.ts';
import { DcModifierHook } from './hooks/DcModifierHook.ts';
import { ForcedTurnHook } from './hooks/ForcedTurnHook.ts';
import { TetherHook } from './hooks/TetherHook.ts';
import { AbilityCheckModeHook } from './hooks/AbilityCheckModeHook.ts';
import { SaveAdvantageVsHook } from '@/combat/stateEngine/hooks/SaveAdvantageVsHook.ts';
import { ShareDamageHook } from '@/combat/stateEngine/hooks/ShareDamageHook.ts';
import { SightHook } from '@/combat/stateEngine/hooks/SightHook.ts';
import { SacredWeaponHook } from '@/combat/stateEngine/hooks/SacredWeaponHook.ts';
import { applyCondition, clearCondition } from '../runtime/statusEffects.ts';
import { recomputeLightSources } from '../runtime/environment.ts';
import { BlinkHook, vanish } from '@/combat/runtime/vanish.ts';
import { polymorph } from '@/combat/runtime/polymorph.ts';
import { moveToPending } from '@/combat/runtime/walls.ts';
import { dungeonOf, fightOf } from '../../state.ts';

/** The pick that means "keep the weapon's own damage type" in a spell's damageTypeOptions (Shillelagh). */
export const WEAPON_TYPE_CHOICE = "The weapon's own type";

export interface SpellHookContext {
  /** abilityCheckMode only — the caster's cast-time pick (Hex's chosen ability). */
  chosenAbility?: AbilityKey | undefined;
  /** weaponAttackOverride / sacredWeapon only — the main-hand weapon the spell or feature was used on (Shillelagh, Sacred Weapon). */
  heldWeaponId?: string | undefined;
  /** Who the hook attaches to — the caster for 'self' specs, an affected target otherwise. */
  ownerId: string;
  casterId: string;
  casterLevel: number;
  slotLevel: number;
  currentRound: number;
  /** onHitBonusDamage only — the specific target the owner's hits are checked against. */
  markedTargetId?: string | undefined;
  /** recurringDamage + saveToEnd only — the fixed DC re-rolled against every trigger (Searing Smite's Burning). */
  dc?: number;
  /** appliesIf gate only — the actual target's creature type, checked once here rather than trusting the caller to have pre-filtered (Cause Fear's Construct/Undead immunity). */
  targetCreatureType?: CreatureType;
  /** gameTime duration only — the campaign's current worldTimeSecs, needed to turn a relative gameSecs into the absolute expiry timestamp GameTimeExpiryHook is swept against. */
  currentWorldTimeSecs?: number | undefined;
  /** recurringDamage's scaling/tempHpScaling, mode 'ability-mod' only — the caster's spellcasting ability modifier, frozen at cast time same as dc (Heroism's temp HP). */
  casterAbilityMod?: number | undefined;
  /** damageResistance's damageTypeOptions only — the caster's cast-time pick (Resistance's chosen damage type), same client payload field EffectSpec.damageTypeOptions already reads. */
  chosenDamageType?: string | undefined;
  /** rollModifier's scopedToChosenSkill only — the caster's cast-time pick (Guidance's chosen skill), see SpellCombatMeta.skillOptions. */
  chosenSkill?: string | undefined;
  /** The cast's mode pick (`chosenMode`) — a magicAura hook's masked creature type. */
  chosenMode?: string | undefined;
}

/** Instantiates the class a HookSpec names. Returns null for specs missing the data their type needs. `acBonus` is the
 * caster's held wand core on top of the AC the spell grants (Unicorn Hair on Mage Armor/Shield). */
function hookFromSpec(spec: HookSpec, source: string, ctx: SpellHookContext, acBonus = 0): Hook | null {
  const base = { ownerId: ctx.ownerId, source, kind: spec.type, ...(spec.priority !== undefined ? { priority: spec.priority } : {}), ...(spec.spentWithAttack ? { spentWithAttack: true } : {}), ...(spec.ownTurnOnly ? { ownTurnOnly: true } : {}) };

  switch (spec.type) {
    case 'acModifier':
      if (spec.value === undefined) return null;
      return new AcModifierHook({ ...base, value: spec.value > 0 ? spec.value + acBonus : spec.value });
    case 'dcModifier':
      if (spec.value === undefined) return null;
      return new DcModifierHook({ ...base, value: spec.value });
    case 'recurringDamage':
      // Needs at least a damage tick, a temp-hp tick, or a condition to track — a spec with none
      // of those has nothing for this hook to do. Cause Fear/Ray of Sickness/Wrathful Smite's
      // Frightened/Poisoned use it purely for the conditionName + duration/saveToEnd side, no
      // scaling at all; Heroism uses it purely for the tempHpScaling side.
      if (!spec.scaling && !spec.tempHpScaling && !spec.conditionName && !spec.conditionNames?.length && !spec.pacifies && !spec.saveToEnd && !spec.regainsHp) return null; // or a heal tick (Regenerate)
      return new RecurringDamageHook({
        pacifies: spec.pacifies, endsIfAllySeenDamaged: spec.endsIfAllySeenDamaged, endsIfOwnerActs: spec.endsIfOwnerActs, endsOnlyThis: spec.endsOnlyThis, tallyTo: spec.tallyTo, regainsHp: spec.regainsHp, saveEndsSpell: spec.saveEndsSpell,
        ...base,
        casterId: ctx.casterId,
        casterLevel: ctx.casterLevel,
        slotLevel: ctx.slotLevel,
        scaling: spec.scaling,
        damageType: spec.damageType,
        tempHpScaling: spec.tempHpScaling,
        casterAbilityMod: ctx.casterAbilityMod,
        conditionName: spec.conditionName,
        conditionNames: spec.conditionNames,
        saveToEnd: spec.saveToEnd,
        saveOnlyUnseen: spec.saveOnlyUnseen,
        resaveOnlyOnDamage: spec.resaveOnlyOnDamage,
        saveBeforeDamage: spec.saveBeforeDamage,
        dc: ctx.dc,
        stage: spec.recurringStage,
        escapeSkillCheck: spec.escapeSkillCheck,
        escapeEndsSpell: spec.escapeEndsSpell,
        escapeHelpers: spec.escapeHelpers,
        endsIfCasterDamages: spec.endsIfCasterDamages,
        endsIfDamaged: spec.endsIfDamaged,
        endsIfCasterIncapacitated: spec.endsIfCasterIncapacitated,
        endsOnCasterHostility: spec.endsOnCasterHostility,
        revealsOnEnd: spec.revealsOnEnd,
        endsIfAllyDamages: spec.endsIfAllyDamages,
        escalatesTo: spec.escalatesTo,
        resavesOnDamage: spec.resavesOnDamage,
        endsIfShaken: spec.endsIfShaken,
      });
    case 'onHitBonusDamage':
      // markedTargetId locks the bonus to one creature (Hunter's Mark) — omitted entirely, it
      // applies to every hit the owner lands for the duration (Divine Favor, Zephyr Strike).
      return new OnHitBonusDamageHook({
        ...base,
        markedTargetId: ctx.markedTargetId,
        scaling: spec.scaling,
        damageType: spec.damageType,
        casterLevel: ctx.casterLevel,
        slotLevel: ctx.slotLevel,
        consumeOnUse: spec.consumeOnUse,
        weaponOnly: spec.weaponAttacksOnly,
        requiresAttackAbility: spec.requiresAttackAbility,
        ...(spec.targetWithinFt !== undefined ? { requires: (e: StateEngine, d: DamageContext) => !!d.fromAttackRoll && withinFt(e.campaignId, ctx.ownerId, d.targetId, spec.targetWithinFt!) } : {}), // Conjure Minor Elementals
      });
    case 'grantAdvantage':
      // self:true (Zephyr Strike) registers under a different kind so the attacker-side query in
      // combat.ts (hasHookOwnedBy(attackerId, 'grantAdvantageSelf')) never collides with the
      // ordinary target-side one (Faerie Fire/Guiding Bolt, kind 'grantAdvantage'). disadvantage
      // (Frostbite's "disadvantage on the next weapon attack it makes") is the same bookkeeping
      // shape again — the hook itself doesn't care which direction, only which kind string the
      // query site checks and which of withAdvantage/withDisadvantage it feeds into — so it's a
      // third kind on the identical class rather than a new one. Target-side disadvantage
      // (no `self`) has no consumer yet, so it's left registering as plain 'grantAdvantage' —
      // wrong if one ever shows up, fix then.
      return new GrantAdvantageHook({
        ...base,
        kind: spec.self
          ? (spec.disadvantage ? (spec.weaponAttacksOnly ? 'grantDisadvantageSelfWeapon' : 'grantDisadvantageSelf') : spec.selfSpellAttacksOnly ? 'grantAdvantageSelfSpellOnly' : spec.weaponAttacksOnly ? 'grantAdvantageSelfWeapon' : 'grantAdvantageSelf')
          : base.kind,
        consumeOnUse: spec.consumeOnUse, self: spec.self, speedBonusOnUseFt: spec.speedBonusOnUseFt, weaponOnly: spec.weaponAttacksOnly,
        exceptTargetId: spec.exceptCaster ? ctx.casterId : undefined, onlyTargetId: spec.onlyCaster ? ctx.casterId : spec.markedTargetOnly ? ctx.markedTargetId : undefined, anyD20Test: spec.anyD20Test,
        nearCasterFt: spec.nearCasterFt, casterId: ctx.casterId, outlines: spec.outlines,
      });
    case 'damageResistance': {
      if (!spec.resistanceMode) return null;
      const chosenType = spec.damageTypeOptions && ctx.chosenDamageType && spec.damageTypeOptions.includes(ctx.chosenDamageType) ? ctx.chosenDamageType : undefined;
      const damageType = chosenType ?? spec.damageType;
      if (!damageType && !spec.spellName) return null;
      return new DamageResistanceHook({ ...base, damageType, spellName: spec.spellName, mode: spec.resistanceMode, reduceDieSize: spec.reduceDieSize, oncePerTurn: spec.oncePerTurn, consumeOnUse: spec.consumeOnUse });
    }
    case 'acOverride':
      if (spec.baseValue === undefined) return null;
      return new AcOverrideHook({ ...base, baseValue: spec.baseValue + acBonus, requiresUnarmored: spec.requiresUnarmored });
    case 'retaliateDamage':
      if (!spec.scaling) return null;
      return new RetaliationDamageHook({ ...base, scaling: spec.scaling, damageType: spec.damageType, casterLevel: ctx.casterLevel, slotLevel: ctx.slotLevel, ignoresTempHp: spec.ignoresTempHp });
    case 'attackerDisadvantage':
      if (!spec.creatureTypes?.length && !spec.allAttackers) return null;
      return new AttackerDisadvantageHook({ ...base, creatureTypes: spec.creatureTypes ?? [], exceptSenses: spec.exceptSenses });
    case 'blink':
      return new BlinkHook(base);
    case 'vanish':
      return null; // registerSpellHooks vanishes the creature itself (combat/runtime/vanish.ts)
    case 'levitate':
      return null; // registerSpellHooks lifts the creature itself (combat/runtime/levitate.ts)
    case 'polymorph':
      return null; // registerSpellHooks shapes the creature itself (combat/runtime/polymorph.ts)
    case 'movedTo':
      return null; // registerSpellHooks moves the creature itself (combat/runtime/walls.ts)
    case 'divineWord':
      return null; // registerSpellHooks speaks it itself (combat/runtime/evocation7.ts)
    case 'leavesFight':
      return null; // registerSpellHooks takes the creature out of the fight itself (Imprisonment)
    case 'confusion':
      return new ConfusionHook(base);
    case 'deathWard':
      return new DeathWardHook(base);
    case 'extraAction':
      return new ExtraActionHook(base);
    case 'noAttacks': // bookkeeping: the attack and cast gates ask for it (Gaseous Form)
    case 'noSpells': // bookkeeping: the cast gate asks for it (Befuddlement)
    case 'glibness': // bookkeeping: a Charisma check's d20 counts as 15 at least (rollCheck)
    case 'unhindered': // bookkeeping: speed reductions are ignored (Freedom of Movement)
      return new CastMarkerHook({ ...base, casterId: ctx.casterId });
    case 'forcedDodge':
      return spec.dodgeSave && ctx.dc !== undefined ? new ForcedDodgeHook({ ...base, ability: spec.dodgeSave, dc: ctx.dc }) : null;
    case 'castMarker':
      return new CastMarkerHook({ ...base, casterId: ctx.casterId });
    case 'maxHealing': // bookkeeping only, like a cast marker: healingMaxed (damage.ts) asks for it
    case 'nondetection': // bookkeeping only: castStepRefusal refuses a Divination spell at its owner
      return new CastMarkerHook({ ...base, casterId: ctx.casterId });
    case 'healingBlock':
      return new HealingBlockHook(base);
    case 'sanctuaryWard':
      if (ctx.dc === undefined) return null;
      return new SanctuaryWardHook({ ...base, dc: ctx.dc });
    case 'speedModifier':
      if (spec.multiplier === undefined && spec.bonusFt === undefined && spec.capFt === undefined) return null;
      return new SpeedModifierHook({ ...base, multiplier: spec.multiplier, bonusFt: spec.bonusFt, capFt: spec.capFt });
    case 'linkedActionEconomy':
      return new LinkedActionEconomyHook({ ...base, everyTurn: spec.everyTurn });
    case 'reactionLock':
      // opportunityOnly (Shocking Grasp) registers under a narrower kind so it only blocks
      // Opportunity Attacks specifically, not every reaction the owner has (Shield, Hellish
      // Rebuke, ...) the way Arms of Hadar's full-block does — same class, different kind string,
      // same trick GrantAdvantageHook already uses for self/disadvantage.
      return new ReactionLockHook({ ...base, kind: spec.opportunityOnly ? 'opportunityAttackLock' : base.kind });
    case 'actionUnlock':
      if (!spec.action) return null;
      return new ActionUnlockHook({ ...base, action: spec.action, oncePerTurn: spec.oncePerTurn, grantsMovementFt: spec.grantsMovementFt });
    case 'provokeImmunity':
      return new ProvokeImmunityHook(base);
    case 'sacredWeapon':
      if (!ctx.heldWeaponId) return null;
      return new SacredWeaponHook({ ...base, weaponId: ctx.heldWeaponId });
    case 'rollModifier': {
      if ((!spec.dieSize && spec.flatBonus === undefined) || !spec.sign) return null;
      // Blade Ward, Guidance, and Mind Sliver each register under their own narrower kind so
      // they're only ever read at the roll they actually apply to (bladeWardPenalty; roll:check
      // filtered by skill; rollSavingThrow only), never mistaken for a Bless/Bane-style
      // every-attack-and-save modifier.
      const kind = spec.appliesToAttacker ? 'rollModifierVsAttacker'
        : spec.scopedToChosenSkill || spec.skill ? 'rollModifierCheck'
        : spec.savesOnly ? 'rollModifierSaveOnly'
        : spec.forInitiative ? 'rollModifierInitiative'
        : base.kind;
      return new RollModifierHook({ ...base, kind, dieSize: spec.dieSize ?? 0, sign: spec.sign, skill: spec.skill ?? (spec.scopedToChosenSkill ? ctx.chosenSkill : undefined), consumeOnUse: spec.consumeOnUse, flat: spec.flatBonus, exceptAttackerId: spec.notByCaster ? ctx.casterId : undefined, saveAbility: spec.saveAbility });
    }
    case 'outgoingDamagePenalty':
      return new OutgoingDamagePenaltyHook({ ...base, dieSize: spec.penaltyDie ?? 8, weaponHitsOnly: spec.weaponHitsOnly });
    case 'mirrorImage':
      return new MirrorImageHook({ ...base, duplicates: spec.duplicates ?? 3 });
    case 'magicAura':
      if (!ctx.chosenMode || !(CREATURE_TYPES as readonly string[]).includes(ctx.chosenMode)) return null;
      return new MagicAuraHook({ ...base, maskType: ctx.chosenMode as CreatureType });
    case 'seesInvisible':
    case 'revealedTo':
      return new SightHook({ ...base, casterId: ctx.casterId });
    case 'shareDamage':
      return new ShareDamageHook({ ...base, casterId: ctx.casterId, rangeFt: spec.bondRangeFt ?? 60 });
    case 'saveAdvantageVs':
      if (!spec.saveAdvantageVs?.length) return null;
      return new SaveAdvantageVsHook({ ...base, conditions: spec.saveAdvantageVs });
    case 'conditionImmunity':
      if (!spec.immuneConditions?.length) return null;
      return new ConditionImmunityHook({ ...base, immuneConditions: spec.immuneConditions });
    case 'illusionTag':
      if (ctx.dc === undefined) return null;
      return new IllusionTagHook({ ...base, tagName: spec.illusionTagName ?? 'Illusion', dc: ctx.dc });
    case 'movementDamage':
      if (!spec.scaling || spec.thresholdFt === undefined) return null;
      return new MovementDamageHook({
        ...base, casterId: ctx.casterId, casterLevel: ctx.casterLevel, slotLevel: ctx.slotLevel,
        scaling: spec.scaling, damageType: spec.damageType, thresholdFt: spec.thresholdFt, consumeOnUse: spec.consumeOnUse,
      });
    case 'illuminationSource':
      if (spec.illuminationRadiusFt === undefined) return null;
      return new IlluminationSourceHook({ ...base, radiusFt: spec.illuminationRadiusFt });
    case 'forcedTurn':
      return new ForcedTurnHook({ ...base, casterId: ctx.casterId, forcedMove: spec.forcedMove, dropsHeld: spec.dropsHeld, forcedCondition: spec.forcedCondition, everyTurn: spec.everyTurn });
    case 'tether':
      if (spec.tetherFt === undefined) return null;
      return new TetherHook({ ...base, casterId: ctx.casterId, tetherFt: spec.tetherFt, endsIfAllyDamages: spec.endsIfAllyDamages, endsOnCasterTargetsOthers: spec.endsOnCasterTargetsOthers });
    case 'abilityCheckMode':
    {
      const ability = spec.checkAbility ?? ctx.chosenAbility;
      if (!ability) return null;
      return new AbilityCheckModeHook({ ...base, ability, sign: spec.advantage ? 1 : -1, alsoSaves: spec.alsoSaves, savesOnly: spec.savesOnly, deathSaves: spec.alsoDeathSaves });
    }
    case 'weaponAttackOverride':
      return new WeaponAttackOverrideHook({
        ...base,
        damageDie: spec.scaling ? resolveSpellDamageDice(spec.scaling, ctx.casterLevel, ctx.slotLevel) : undefined,
        weaponId: ctx.heldWeaponId,
        damageType: ctx.chosenDamageType && spec.damageTypeOptions?.includes(ctx.chosenDamageType) && ctx.chosenDamageType !== WEAPON_TYPE_CHOICE ? ctx.chosenDamageType : undefined,
      });
  }
}

/**
 * Builds the cleanup hook a spec's duration implies. 'endOfCombat' needs none — the engine dies
 * with the fight. Every branch also tears down `conditionName` if the spec applied one (see
 * ExpiryHook's own doc) — a spec with no conditionName just passes `undefined` through, a no-op.
 */
function expiryFor(spec: HookSpec, hookId: string, source: string, ctx: SpellHookContext, engine: StateEngine): Hook | null {
  const own = spec.conditionNames ?? (spec.conditionName ? [spec.conditionName] : undefined);
  const names = own && spec.escalatesTo ? [...own, ...spec.escalatesTo] : own;
  const clearCondition: ConditionClear | undefined = names ? { ownerId: ctx.ownerId, name: names } : undefined;
  if (spec.duration.until === 'endOfCombat') return null;
  if (spec.duration.until === 'endOfOwnerTurn') {
    return new EndOfOwnerTurnExpiryHook({ ownerId: ctx.ownerId, anchorId: ctx.ownerId, source, targetHookIds: [hookId], skipCurrentTurn: false, clearCondition });
  }
  if (spec.duration.until === 'startOfOwnerTurn') {
    return new ExpiryHook({ ownerId: ctx.ownerId, source, targetHookIds: [hookId], clearCondition });
  }
  if (spec.duration.until === 'endOfOwnerNextTurn' || spec.duration.until === 'endOfCasterNextTurn') {
    const anchorId = spec.duration.until === 'endOfCasterNextTurn' ? ctx.casterId : ctx.ownerId;
    const duringAnchorTurn = fightOf(engine.campaignId, anchorId)?.currentActor?.id === anchorId;
    return new EndOfOwnerTurnExpiryHook({ ownerId: ctx.ownerId, anchorId, source, targetHookIds: [hookId], skipCurrentTurn: duringAnchorTurn, clearCondition });
  }
  if (spec.duration.until === 'startOfCasterNextTurn') {
    return new ExpiryHook({ ownerId: ctx.ownerId, anchorId: ctx.casterId, source, targetHookIds: [hookId], clearCondition });
  }
  if (spec.duration.until === 'gameTime') {
    const startSecs = ctx.currentWorldTimeSecs ?? 0;
    return new GameTimeExpiryHook({
      ownerId: ctx.ownerId,
      source,
      targetHookIds: [hookId],
      expiresAtSecs: startSecs + (spec.duration.gameSecs ?? 0),
      clearCondition,
    });
  }
  return new RoundExpiryHook({
    ownerId: ctx.ownerId,
    source,
    targetHookIds: [hookId],
    expiresOnRound: ctx.currentRound + (spec.duration.rounds ?? 1),
    clearCondition,
  });
}

/**
 * Registers a set of hook specs onto one participant, plus the expiry jobs their durations
 * imply. Takes the specs + a source name directly (rather than a whole Spell) so a caller can
 * register a partial subset — e.g. only the save-gated hooks a bundled smite failed against
 * (Searing Smite's Burning), out of a spell that also has ungated ones.
 *
 * Recasting replaces rather than stacks — a second Shield should refresh the +5, not make it +10.
 */
export async function registerSpellHooks(engine: StateEngine, specs: HookSpec[], source: string, ctx: SpellHookContext): Promise<void> {
  if (!specs.length) return;

  engine.unregisterBySource(ctx.ownerId, source);
  const grantsAc = specs.some(s => s.type === 'acOverride' || s.type === 'acModifier');
  const caster = grantsAc ? await getCharacter(engine.campaignId, ctx.casterId) : undefined;
  const acBonus = caster ? wandCorePerk(caster, findSpell(source)?.school, 'acBonus') : 0;

  for (const spec of specs) {
    // Same gate as EffectSpec.appliesIf (Divine Smite's Fiend/Undead bonus) — a spec that names
    // creature types skips entirely for a target outside that list (Cause Fear's Construct/Undead
    // immunity), reusing the identical shape and effectApplies rather than a new exclude-list.
    if (spec.appliesIf && !effectApplies({ appliesIf: spec.appliesIf }, ctx.targetCreatureType ?? 'Humanoid')) continue;
    // Off the battlefield until the source ends (Banishment) — combat/runtime/vanish.ts holds it with a VanishHook.
    // Into a Beast until the spell ends (Polymorph) — combat/runtime/polymorph.ts holds it with a PolymorphHook.
    // Moved where the caster points (Telekinesis) — combat/runtime/walls.ts.
    // Divine Word on a creature that failed its save — combat/runtime/evocation7.ts.
    // Out of the fight for good, alive (Imprisonment) — as a creature that fled, so it counts toward victory.
    if (spec.type === 'leavesFight') {
      const fight = fightOf(engine.campaignId, ctx.ownerId);
      const p = fight?.findParticipant(ctx.ownerId);
      if (fight && p) (await import('@/combat/parley.ts')).applyParley(engine.campaignId, fight, { id: p.teamId, name: p.name }, 'flee', [p]);
      continue;
    }
    if (spec.type === 'divineWord') { await (await import('@/combat/runtime/evocation7.ts')).divineWord(engine.campaignId, ctx.ownerId, ctx.casterId, source); continue; }
    if (spec.type === 'movedTo') { await moveToPending(engine.campaignId, ctx.ownerId, ctx.casterId, findSpell(source)?.combat?.movesTarget?.ft ?? 30); continue; }
    if (spec.type === 'polymorph') { await polymorph(engine, ctx.ownerId, ctx.casterId, source); continue; }
    if (spec.type === 'vanish') { await vanish(engine.campaignId, ctx.ownerId, spec.plane ?? 'a demiplane', source, spec.refuge); continue; }
    // Lifted into the air until the spell ends (Levitate) — combat/runtime/levitate.ts.
    if (spec.type === 'levitate') { await levitate(engine, { id: `levitate:${source}:${ctx.ownerId}`, ownerId: ctx.ownerId, source, kind: 'levitate' }, spec.heightFt ?? 20, !!spec.fallsWhenEnds); continue; }
    // A hook of the caster's, aimed at the creature the spell landed on (Bestow Curse's extra Necrotic, as Hex's).
    const hc = spec.onCaster ? { ...ctx, ownerId: ctx.casterId, markedTargetId: ctx.ownerId } : ctx;
    const hook = hookFromSpec(spec, source, hc, acBonus);
    if (!hook) continue;
    engine.register(hook);
    const expiry = expiryFor(spec, hook.id, source, hc, engine);
    if (expiry) engine.register(expiry);
    // recurringDamage hooks that represent named condition(s) (Searing Smite's Burning, Tasha's
    // Hideous Laughter's Prone+Incapacitated) apply them the moment they land — RecurringDamageHook
    // itself clears them when the effect ends.
    if (spec.type === 'recurringDamage') {
      for (const name of spec.conditionNames ?? (spec.conditionName ? [spec.conditionName] : [])) {
        await applyCondition(engine.campaignId, ctx.ownerId, name, ctx.casterId);
      }
    }
    // Immune to a condition means it can't be on them: a Frightened already there goes (Heroism).
    if (spec.type === 'conditionImmunity') {
      for (const name of spec.immuneConditions ?? []) await clearCondition(engine.campaignId, ctx.ownerId, name);
    }
  }

  // Light spells need their glow on the map the instant they're cast, not on the next
  // turn-start sweep — cheap no-op for every other spell.
  if (specs.some(s => s.type === 'illuminationSource')) await recomputeLightSources(engine.campaignId, dungeonOf(engine.campaignId, ctx.ownerId));
}
