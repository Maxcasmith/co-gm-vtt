import type { DamageContext, StoredFamiliar, Weapon, WeaponMastery, Spell, SpellAttackResult, RollBreakdown, RollModifier, SpellSaveOutcome, SpellSaveResult, CreatureType, Character, ActionResource, AttackContext, DungeonEntity, EffectSpec, AbilityKey, HookSpec, UnarmedMode, Condition, SpellCombatMeta, Dungeon, RollModeSource, AttackPreview, AttackPreviewRequest } from 'shared';
import { COVER_BONUS, CREATURE_SIZES, SIZE_CELLS, castsOnSelf, gapFt, type CreatureSize, inArea, type SpellArea, concentrationSecsAt, targetTypeBlocker, targetClusterBlocker, armsOnNextHit, setTempHp, effectiveWeaponProfs, hitDiceLeft, spellcastingAbilityFor, CLASS_SAVING_THROWS, isAmmunition, isWeapon, isMonkWeapon, statMod, spellRangeFeet, resolveForcedMovement, findPath, effectApplies, actionCostFromCastingTime, requiresConcentration, resolveSpellDamageDice, hasOriginFeat, hasClassLevel, ABILITY_DEFS, trySpendResource, trySpendResourceAmount, resourceCurrent, getSenses, illuminationAt, hasLineOfSight, closedDoorCells, randomForcedStep, monkMartialArtsActive, monkLevel, martialArtsDie, breathWeaponSpell, ownsAbility, invocationSpell, PACT_FAMILIAR_FORMS, FAMILIAR_FORMS, FAMILIAR_KINDS, isPactWeapon, weaponDamageType, PACT_WEAPON_CHOICES, PACT_WEAPON_DAMAGE_TYPES, grappleAttackSources, grapplerOf, speedFt, characterSize, heldWeaponBlocker, spellTargetCount, spellDurationSecs, IMBUED_PREFIX, IMBUED_REUSABLE, IMBUED_PLUS_MOD, WEAPON_TYPE_PICK, activeMastery, offhandAttackFor, unarmedStrikeFor } from 'shared';
import { randomUUID } from 'crypto';
import { getCharacter, updateCharacter, listCharacters, getConfig, saveDungeon, getHouseRules, loadPartyAllies, savePartyAllies } from '../storage.ts';
import { getFeatureProvider, hasFeatureProvider } from '../providers/index.ts';
import { generateCombatFlavour, generateSpellSaveFlavour } from '../session-processor/imagePrompts.ts';
import { Participant, type Encounter } from '../domain/encounter.ts';
import { logError, logDebug } from '../logger.ts';
import { io, campaignRoom, fightOf, toFight, toFightOf, positionsOf, dungeonOf, fightDungeon, toDungeon, playerSocketIds, pendingWeaponBonuses, type PendingWeaponBonus, connected, getStateEngine, STAT_FULL, PLAYER_SIGHT_RADIUS, toDungeonOf } from '../state.ts';
import { toClientDungeon, broadcastDungeon } from '../dungeon/index.ts';
import { registerSpellHooks } from '../combat/stateEngine/registerSpellHooks.ts';
import { RecurringDamageHook } from '../combat/stateEngine/hooks/RecurringDamageHook.ts';
import { attackRollMods, averageAttackDice } from '../combat/stateEngine/hooks/RollModifierHook.ts';
import type { AcModifierHook } from '../combat/stateEngine/hooks/AcModifierHook.ts';
import type { Creature } from '../domain/creature.ts';
import { dcBonusFor } from '../combat/stateEngine/hooks/DcModifierHook.ts';
import type { WeaponAttackOverrideHook } from '../combat/stateEngine/hooks/WeaponAttackOverrideHook.ts';
import { resolveReaction } from '../combat/stateEngine/reactionPrompt.ts';
import { rollD20, adv, dis, keptDie, withModifiers, reconcile, sumModifiers, rollDice, rollDiceRerollLow, fmtMod, rollApplicableDamage, rollApplicableHeal, rollChainableDamage, resolveHit, maxDiceValue, rollCritDamage, exhaustionLine } from '../combat/dice.ts';
import { conditionModeSources, targetModeSources } from '../combat/conditions/rollModeFor.ts';
import { applyDamageToCreature, applyDamageToPlayer, applyHealingToPlayer, applyHealingToCreature, grantTempHpToPlayer, bladeWardPenalty, endHostilityCharms } from '../combat/runtime/damage.ts';
import { findPart, partStruck } from '../combat/bodyParts.ts';
import { finaleTells } from '../combat/finishHim.ts';
import { endSummon, summonMoveGate } from '../combat/runtime/summons.ts';
import { resolveHoldEscape } from '../combat/runtime/escape.ts';
import { isLineObscured } from '../combat/runtime/hazards.ts';
import { advanceTurn, updateAlertSelection, resolveAlertPause } from '../combat/runtime/lifecycle.ts';
import { tryRitualCast } from '../combat/runtime/ritual.ts';
import { trySpendSpellCast, spellCastBlocker, offerLuckAttackReroll, trySpendHeroicInspiration } from '../combat/runtime/resources.ts';
import { emitResources, emitSpellVfx } from '../combat/runtime/shared.ts';
import { commitEquipment } from './inventory.ts';
import { compelledWalk } from '../combat/runtime/forcedMove.ts';
import { resolveCreatureAttack } from '../combat/runtime/ai.ts';
import { applyCondition, clearCondition, breakSanctuaryOn, hideSelf, revealHidden, effectiveSpeedFor, charmerIds } from '../combat/runtime/statusEffects.ts';
import { startConcentrating, isConcentratingOn, concentrationLinkOf, breakConcentration, linkConcentrationCondition, linkConcentrationTarget } from '../combat/runtime/concentration.ts';
import { revealToCaster } from '../combat/runtime/senses.ts';
import { placeIllusion, moveIllusion } from '../combat/runtime/illusions.ts';
import { rollSavingThrow, rollSave, rollSkillCheck, effectConditions, investigateIllusion, emitCombatRoll } from '../combat/runtime/rolls.ts';
import { checkTrapAt } from '../combat/runtime/traps.ts';
import type { CastMarkerHook } from '../combat/stateEngine/hooks/CastMarkerHook.ts';
import { standUp } from '../combat/runtime/prone.ts';
import { extinguishArea, igniteObjectsIn, igniteObjectsInArea } from '../combat/runtime/objects.ts';
import { spellRangeBlocker } from '../combat/runtime/range.ts';
import { sightBlocker } from '../combat/runtime/invisibility.ts';
import { launchBlocker, planLaunch, landObject } from '../combat/runtime/launch.ts';
import { extinguishBurning, hasStandardBurning } from '../combat/runtime/burning.ts';
import { resolveSpellAttackOnObject } from '../combat/runtime/objects.ts';
import { hpOf, maxHpOf, sizeOf } from '../combat/ai/planEvaluator.ts';
import { coverFrom, coverSaveEffect } from '../combat/runtime/cover.ts';
import { hookAttackModeSources } from '../combat/stateEngine/attackModeSources.ts';
import { canMove, applyElevationChange, checkMovementTriggers, takenCells } from '../combat/runtime/movement.ts';
import { tetherBlocks, endTethersOnCasterTargets } from '../combat/runtime/tether.ts';
import { fearBlocks } from '../combat/runtime/fear.ts';
import type { ActionUnlockHook } from '../combat/stateEngine/hooks/ActionUnlockHook.ts';
import { endSpellEarly } from '../combat/runtime/spellEnd.ts';
import { tokenKey } from '../combat/ai/planEvaluator.ts';
import { resolveUnarmedSpecial, tryPunchAndGrab, releaseGrapple, dragGrappled, endBrokenGrapples } from '../combat/runtime/grapple.ts';
import { getWorldTimeSecs, litAt, DARKVISION_THRESHOLD } from '../combat/runtime/environment.ts';
import { stabilizeParticipant, stabilizeBlocker, revivifyBlocker, reviveCharacter } from '../combat/runtime/deathSaves.ts';
import { legendaryResists } from '../combat/legendary.ts';
import { checkDungeonProximity, toggleDoor, updateFollowers, useStairs } from '../dungeon/runtime.ts';
import { applyEffects } from '../effects.ts';
import type { JoinContext } from './context.ts';
import { inSession } from './context.ts';
import { postChat } from '../partyGroups.ts';
import { withinFt } from '../combat/runtime/proximity.ts';

/** Staggers multi-target spell resolution (Magic Missile's darts, Bless's allies, ...) so results land one at a time rather than all at once. */
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** Cells a side the participant `id` covers on the map — 1 for a hero or a Medium creature, 2 for a Large one. */
function cellsOfId(cid: string, id: string): number {
  const p = fightOf(cid, id)?.findParticipant(id);
  return SIZE_CELLS[p ? sizeOf(p) : 'Medium'];
}

/** Every living participant within radiusFt (Chebyshev, 5ft/cell — same convention as checkTrapAt/RetaliationOfferHook's range check) of a grid point. Positions are best-effort; a participant with no placed token is skipped rather than assumed in range. Exported for origin points that aren't an existing participant (e.g. an environmental blast). */
export function participantsNearPoint(cid: string, encounter: Encounter, gx: number, gy: number, radiusFt: number, excludeIds: Set<string> = new Set(), pointSize: CreatureSize = 'Medium'): string[] {
  const positions = fightDungeon(cid, encounter)?.positions ?? {};
  const all = [...encounter.players, ...encounter.enemies];
  return all
    .filter(p => !p.isDead() && !excludeIds.has(p.id))
    .filter(p => {
      const pos = positions[p.id] ?? positions[p.name];
      if (!pos) return false;
      // Any of its cells will do: a Large creature is near a point its far side touches. A point that is itself a creature's
      // place (pointSize) counts from that creature's whole space.
      return gapFt({ gx, gy }, pointSize, pos, sizeOf(p)) <= radiusFt;
    })
    .map(p => p.id);
}

/**
 * True if a living creature on the opposing team is within 5ft of (gx,gy) — the "hostile creature
 * within reach" condition a ranged weapon/spell attack imposes Disadvantage under (PHB: "you have
 * Disadvantage on an attack roll with a ranged weapon if a hostile creature is within 5 feet of
 * you"). ponytail: skips the "unless that creature is Incapacitated" carve-out — no cheap sync
 * access to an arbitrary nearby participant's conditions from here; add if it matters in practice.
 */
export function hasHostileWithinMeleeRange(cid: string, actorId: string, gx: number, gy: number): boolean {
  const encounter = fightOf(cid, actorId);
  const actor = encounter?.findParticipant(actorId);
  if (!encounter || !actor) return false;
  return participantsNearPoint(cid, encounter, gx, gy, 5, new Set([actorId]), sizeOf(actor))
    .some(id => encounter.findParticipant(id)?.teamId !== actor.teamId);
}

/**
 * True if a living, non-Incapacitated ally of actorId (same team, excluding actorId) is within
 * 5ft of (gx,gy) — Sneak Attack's (2024 PHB) "ally within 5 feet of the target" substitute for
 * Advantage. Unlike hasHostileWithinMeleeRange this does check Incapacitated, since Sneak
 * Attack's own text calls it out by name.
 */
async function hasHelpfulAllyWithinMeleeRange(cid: string, actorId: string, gx: number, gy: number): Promise<boolean> {
  const encounter = fightOf(cid, actorId);
  const actor = encounter?.findParticipant(actorId);
  if (!encounter || !actor) return false;
  const allyIds = participantsNearPoint(cid, encounter, gx, gy, 5, new Set([actorId]))
    .filter(id => encounter.findParticipant(id)?.teamId === actor.teamId);
  for (const id of allyIds) {
    const participant = encounter.findParticipant(id);
    if (!participant) continue;
    const conditions = participant.isPlayer
      ? (await getCharacter(cid, id))?.conditions
      : encounter.findCreature(id)?.conditions;
    if (!conditions?.some(c => c.name === 'Incapacitated')) return true;
  }
  return false;
}

/** Every living participant within radiusFt of centerId's own token, centerId included — see participantsNearPoint for the underlying distance rule. */
function nearbyParticipantIds(cid: string, centerId: string, radiusFt: number): string[] {
  const encounter = fightOf(cid, centerId);
  if (!encounter) return [];
  const positions = positionsOf(cid, centerId);
  const all = [...encounter.players, ...encounter.enemies];
  const center = all.find(p => p.id === centerId);
  const centerPos = center ? (positions[center.id] ?? positions[center.name]) : undefined;
  if (!centerPos) return center && !center.isDead() ? [centerId] : [];
  const rest = participantsNearPoint(cid, encounter, centerPos.gx, centerPos.gy, radiusFt, new Set([centerId]));
  return center?.isDead() ? rest : [centerId, ...rest];
}

/**
 * Resolves a save-based AoE splash (Hail of Thorns' "target and each creature within 5ft",
 * Ice Knife's Cold burst) against every living creature within radiusFt of centerId, centerId
 * included. Shared by the bundled-weapon-hit path and the ranged-spell-attack path since both
 * need the identical "gather nearby, roll a save each, apply the same damage effects" shape —
 * only how the caller gets to a centerId differs.
 */
async function resolveSplashAoE(
  cid: string, casterId: string, casterName: string, spellName: string,
  centerId: string, radiusFt: number, effects: EffectSpec[], saveAbility: AbilityKey, halfOnSave: boolean, dc: number,
  casterLevel: number, slotLevel: number, excludeIds: Set<string> = new Set(),
): Promise<void> {
  const encounter = fightOf(cid, centerId);
  if (!encounter) return;
  const engine = getStateEngine(cid);
  const outcomes: SpellSaveOutcome[] = [];

  for (const targetId of nearbyParticipantIds(cid, centerId, radiusFt).filter(id => !excludeIds.has(id))) {
    const participant = encounter.findParticipant(targetId);
    if (!participant || participant.isDead()) continue;

    const { saved, roll, total, breakdown } = await rollSavingThrow(cid, targetId, saveAbility, dc, effectConditions(effects));
    const targetType: CreatureType = participant.isPlayer ? 'Humanoid' : (participant.creature?.creatureType ?? 'Humanoid');
    const rolledDamage = rollApplicableDamage(effects, targetType, casterLevel, slotLevel);

    let damage: number | undefined;
    let resistances: DamageContext['resistances'];
    if (rolledDamage && (!saved || halfOnSave)) {
      const dmgCtx = await engine.trigger('beforeDamage', {
        sourceId: casterId, targetId, targetName: participant.name,
        amount: saved ? Math.floor(rolledDamage.total / 2) : rolledDamage.total,
        damageType: rolledDamage.damageType, sourceName: spellName,
      });
      damage = Math.max(0, dmgCtx.amount);
      resistances = dmgCtx.resistances;
      if (participant.isPlayer) await applyDamageToPlayer(cid, participant, damage, { sourceId: casterId, damageType: rolledDamage.damageType });
      else await applyDamageToCreature(cid, targetId, damage, { damageType: rolledDamage.damageType });
      await engine.trigger('afterDamage', dmgCtx);
    }

    outcomes.push({
      targetId, targetName: participant.name, isPC: participant.isPlayer,
      roll, breakdown, total, dc, saved, damage, damageType: rolledDamage?.damageType, resistances,
      remainingHp: participant.isPlayer ? participant.currentHp : participant.creature?.currentHp,
      targetDead: participant.isDead(),
    });
  }

  if (outcomes.length) {
    toFight(encounter).emit('combat:spell:save:result', { casterName, spellName, dc, saveAbility, slotLevel, outcomes });
  }
}

/** When a spell that lasts a fixed time runs out on the world clock — undefined for one that doesn't (Instantaneous, Until dispelled). */
async function expiryOf(cid: string, spell: Spell): Promise<number | undefined> {
  const secs = spellDurationSecs(spell);
  return secs ? await getWorldTimeSecs(cid) + secs : undefined;
}

/** Drops a spell's `grantsItem` spec straight into the caster's inventory (Goodberry's ten berries) — stacked as one Consumable entry, same shape `consumable:used` already decrements. They vanish when the spell's duration runs out (expireSpellCreations). */
async function grantItem(cid: string, casterId: string, spec: NonNullable<Spell['combat']>['grantsItem'], spell: Spell): Promise<void> {
  if (!spec) return;
  const expiresAtSecs = await expiryOf(cid, spell);
  const item = {
    id: randomUUID(), type: 'consumable' as const,
    name: spec.name, description: spec.description, quantity: spec.quantity,
    effect: spec.effect, actionCost: spec.actionCost,
    ...(expiresAtSecs !== undefined ? { expiresAtSecs } : {}),
  };
  await updateCharacter(cid, casterId, c => ({ ...c, inventory: [...(c.inventory ?? []), item] }));
  const sid = playerSocketIds.get(casterId);
  if (sid) io.to(sid).emit('character:inventory:add', [item]);
}

/**
 * Magic Stone: imbues pebbles — thrown weapons in the caster's inventory that use the spell's casting
 * ability (see IMBUED_PREFIX). Casting again ends the spell on any pebbles still affected, so the
 * previous stack is replaced rather than added to. They fade at the next Long Rest, standing in for the minute.
 * The granted weapon (pebbles, Produce Flame's flame) lands in the main hand, ready to throw.
 */
async function grantWeapon(cid: string, casterId: string, spec: NonNullable<Spell['combat']>['grantsWeapon'], spellName: string): Promise<void> {
  if (!spec) return;
  const tag = `${IMBUED_PREFIX}${spellName}`;
  const char = await getCharacter(cid, casterId);
  const pebble = {
    id: randomUUID(), type: 'weapon' as const, name: spec.name, description: spec.description, quantity: spec.quantity,
    damage: spec.damageScaling ? (resolveSpellDamageDice(spec.damageScaling, char?.level ?? 1, 0) ?? spec.damage) : spec.damage, damageType: spec.damageType, attackBonus: 0, range: spec.range,
    properties: [...spec.properties, tag, ...(spec.reusable ? [IMBUED_REUSABLE] : []), ...(spec.addsModToDamage ? [IMBUED_PLUS_MOD] : [])],
    isFinesse: false, expiresOnLongRest: true,
  };
  const stale = (char?.inventory ?? []).filter(i => i.type === 'weapon' && (i as Weapon).properties?.includes(tag));
  await updateCharacter(cid, casterId, c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => !stale.some(o => o.id === i.id)), pebble] }));
  const sid = playerSocketIds.get(casterId);
  if (sid) {
    for (const old of stale) io.to(sid).emit('character:inventory:remove', { itemId: old.id, quantity: 0 });
    io.to(sid).emit('character:inventory:add', [pebble]);
  }
  if (!char) return;
  // A two-hander being put down frees the off hand too, as does a stale stack that was in it.
  const prevMain = char.inventory?.find(i => i.id === char.equipment?.mainHand);
  const offHand = char.equipment?.offHand;
  const freesOff = !!offHand && ((!!prevMain && isWeapon(prevMain) && prevMain.twoHanded && offHand === prevMain.id) || stale.some(o => o.id === offHand));
  await commitEquipment(cid, char, { mainHand: pebble.id, ...(freesOff ? { offHand: undefined } : {}) });
}

const FAMILIAR_NAMES = new Set(['Familiar', ...Object.keys(PACT_FAMILIAR_FORMS)]);

/** The Find Familiar modal's pick, trimmed and capped — undefined unless it has a name. */
function sanitizeFamiliar(raw: StoredFamiliar | undefined): StoredFamiliar | undefined {
  if (!raw || typeof raw.name !== 'string' || typeof raw.description !== 'string') return undefined;
  const name = raw.name.trim().slice(0, 40);
  if (!name) return undefined;
  const form = typeof raw.form === 'string' && raw.form in PACT_FAMILIAR_FORMS ? raw.form : undefined;
  const beast = typeof raw.beast === 'string' && raw.beast in FAMILIAR_FORMS ? raw.beast : undefined;
  const kind = FAMILIAR_KINDS.find(k => k === raw.kind);
  return { name, description: raw.description.trim().slice(0, 500), ...(form ? { form } : {}), ...(beast ? { beast } : {}), ...(kind ? { kind } : {}) };
}

/**
 * A summon spell's companion. Find Familiar takes the modal's name/description, its animal shape (Bat, Owl, …) and spirit kind (Celestial, Fey or
 * Fiend), and a Pact of the Chain special form's stat block when the caster has the Pact; it's tagged `familiar` so a later summon replaces it
 * (grantCompanion). Every companion records the spell that conjured it and when that runs out.
 */
function companionFor(char: Character, spell: Spell, familiar: StoredFamiliar | undefined, expiresAtSecs: number | undefined): NonNullable<Spell['combat']>['grantsCompanion'] {
  const base = spell.combat?.grantsCompanion;
  if (!base) return base;
  const summoned = { summonedBy: spell.name, ...(expiresAtSecs !== undefined ? { expiresAtSecs } : {}) };
  if (spell.name !== 'Find Familiar') return { ...base, ...summoned };
  const pact = familiar?.form && char.invocations?.includes('Pact of the Chain') ? PACT_FAMILIAR_FORMS[familiar.form] : undefined;
  const beast = familiar?.beast ? FAMILIAR_FORMS[familiar.beast] : undefined;
  const shape = pact ?? { ...(beast ?? base), creatureType: familiar?.kind ?? 'Fey' };
  return {
    ...shape,
    ...(familiar ? { name: familiar.name } : {}),
    ...(familiar?.description ? { appearance: familiar.description } : {}),
    familiar: true,
    ...summoned,
  };
}

/** Saves the summoned familiar to the caster's stored list (upsert by name) for the modal to offer next time. */
async function rememberFamiliar(cid: string, casterId: string, familiar: StoredFamiliar | undefined): Promise<void> {
  if (!familiar) return;
  const key = familiar.name.toLowerCase();
  const updated = await updateCharacter(cid, casterId, c => ({
    ...c,
    familiars: [...(c.familiars ?? []).filter(f => f.name.toLowerCase() !== key), familiar],
  }));
  const sid = playerSocketIds.get(casterId);
  if (sid && updated?.familiars) io.to(sid).emit('character:familiars:update', { characterId: casterId, familiars: updated.familiars });
}

/**
 * Summons a spell's `grantsCompanion` spec via the same party_join effect a recruited NPC ally
 * uses (persists, auto-joins turn order if combat is active) — tagged with `ownerId: casterId`
 * so the summoner gets the same drag/move control over its token as their own (the "telepathic
 * link," simplified — see EnemyStatBlock.ownerId), and dropped at the caster's own cell so it
 * actually has a token to grab in the first place.
 */
async function grantCompanion(cid: string, casterId: string, casterName: string, spec: NonNullable<Spell['combat']>['grantsCompanion']): Promise<void> {
  if (!spec) return;
  const id = randomUUID();
  // Casting Find Familiar again swaps the form (2024 PHB: "you instead cause it to adopt a new eligible form") — the old one goes, in the fight too.
  if (spec.familiar) {
    // FAMILIAR_NAMES catches familiars summoned before the `familiar` tag existed.
    for (const old of (await loadPartyAllies(cid)).filter(a => a.ownerId === casterId && (a.familiar || FAMILIAR_NAMES.has(a.name)))) await endSummon(cid, old.id);
  }
  await applyEffects(cid, [{ type: 'party_join', ally: { ...spec, id, ownerId: casterId } }], [casterId]);
  const pos = positionsOf(cid, casterName)[casterName] ?? positionsOf(cid, casterName)[casterId];
  if (pos) {
    const positions = positionsOf(cid, casterName);
    positions[id] = { gx: pos.gx, gy: pos.gy };
    toDungeonOf(cid, id).emit('token:moved', { tokenId: id, gx: pos.gx, gy: pos.gy });
  }
}

/**
 * The cell an effect spreads from, for cover: the point the caster picked for a point-origin area
 * (Acid Splash, Sleep), otherwise the caster themself (single targets, Self-origin emanations).
 */
function effectOriginCell(
  combat: SpellCombatMeta | undefined, originGx: number | undefined, originGy: number | undefined, casterCell: { gx: number; gy: number } | undefined,
): { gx: number; gy: number } | undefined {
  if (combat?.area?.origin === 'point' && originGx !== undefined && originGy !== undefined) return { gx: Math.floor(originGx), gy: Math.floor(originGy) };
  return casterCell;
}

/**
 * The payload a spell leaves on its caster's weapon hit — the damage and hooks that resolve against
 * whichever creature the swing lands on. Built once here for both ways a spell reaches a hit: queued
 * by an earlier self-cast (Searing Smite) or bundled into the attack itself (Booming Blade,
 * Green-Flame Blade, Divine Smite), so the two can never drift apart again.
 */
/** 2024 PHB: a Ranged weapon is one that fires ammunition; a thrown Melee weapon (javelin, handaxe) is still a Melee weapon. */
function isRangedWeapon(weapon: Weapon): boolean {
  return !!weapon.ammoSlug || !!weapon.properties?.includes('ammunition');
}

function pendingBonusFor(char: Character, spell: Spell, slotLevel: number): PendingWeaponBonus {
  const combat = spell.combat;
  return {
    spellName: spell.name,
    effects: combat?.onHit ?? [],
    hooks: combat?.hooks,
    save: combat?.save,
    casterLevel: char.level ?? 1,
    slotLevel,
    impactColor: combat?.impactColor,
    impactStyle: combat?.impactStyle,
    splashRadiusFt: combat?.splashRadiusFt,
    splashOnHit: combat?.splashOnHit,
    casterAbilityMod: statMod(char.stats[spellcastingAbilityFor(char, spell.name)]),
    requiresMeleeHit: combat?.requiresMeleeHit,
    requiresRangedHit: combat?.requiresRangedHit,
    saveAdvantageIfSize: combat?.saveAdvantageIfSize,
    endsOnSave: combat?.endsOnSave,
  };
}

/**
 * Spends one of the actor's per-turn resources, telling them why if they have none left.
 * Returns false when the action must not proceed.
 *
 * Only gates the participant whose turn it is — a reaction spent on someone else's turn goes
 * through ReactionOfferHook, which does its own check against the same budget.
 */
/** What a Dash adds: the actor's Speed after conditions and speed hooks (Longstrider's +10, Ray of Frost's -10, Restrained's 0), not the printed number. */
export async function dashFtFor(cid: string, char: Character): Promise<number> {
  return effectiveSpeedFor(cid, char.id, speedFt(char));
}

export function trySpendAction(cid: string, actorId: string, kind: ActionResource): boolean {
  const fight = fightOf(cid, actorId);
  if (fight?.cinematic) return false; // a boss finale holds the fight (combat/finishHim.ts)
  const participant = fight?.findParticipant(actorId);
  if (!participant) return true; // not tracked in this encounter — don't block on missing state
  if (participant.trySpend(kind)) {
    emitResources(cid, participant);
    return true;
  }
  const sid = playerSocketIds.get(actorId);
  const label = kind === 'bonusAction' ? 'bonus action' : kind;
  if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `No ${label} left this turn` });
  return false;
}

/**
 * Nearest living enemy within 30ft of `fromId` not already hit this casting — Chaos Bolt and
 * Chromatic Orb's leap target. Enemies-only pool: RAW allows any creature, but an offensive bolt
 * leaping onto an ally is vanishingly rare table behavior and not worth a mid-resolution targeting
 * prompt.
 */
function pickChainTarget(cid: string, fromId: string, visited: Set<string>, radiusFt = 30): string | undefined {
  const encounter = fightOf(cid, fromId);
  if (!encounter) return undefined;
  const positions = positionsOf(cid, fromId);
  const fromPos = positions[fromId];
  if (!fromPos) return undefined;
  let best: string | undefined;
  let bestDist = Infinity;
  for (const p of encounter.enemies) {
    if (p.isDead() || visited.has(p.id)) continue;
    const pos = positions[p.id];
    if (!pos) continue;
    const dist = Math.max(Math.abs(pos.gx - fromPos.gx), Math.abs(pos.gy - fromPos.gy)) * 5;
    if (dist <= radiusFt && dist < bestDist) { best = p.id; bestDist = dist; }
  }
  return best;
}

// Fallback impact visual for spells that don't declare their own impactColor — keyed by damage
// type so any new damage spell gets a fitting burst for free. 'fire' reuses the flame-lick style
// built for Searing Smite; every other type just tints the default starburst.
// ponytail: one shared color/style per damage type, not a bespoke shape per element — add a new
// TokenSpecialEffect style (like 'fire') the day a specific type needs more than a recolor.
const DAMAGE_TYPE_VISUAL: Record<string, { color: string; style?: 'fire' }> = {
  fire: { color: '#ff8c1a', style: 'fire' },
  cold: { color: '#8fd9ff' },
  lightning: { color: '#7fd4ff' },
  thunder: { color: '#8f7bff' },
  radiant: { color: '#ffe066' },
  necrotic: { color: '#7a3fa0' },
  force: { color: '#c9a0ff' },
  poison: { color: '#7fbf3f' },
  acid: { color: '#9fd63a' },
  psychic: { color: '#ff5fd1' },
  bludgeoning: { color: '#a9825f' },
  piercing: { color: '#d8d8e0' },
  slashing: { color: '#e0b84a' },
};
function impactVisualFor(spellCombat: Spell['combat'], damageType: string | undefined): { color: string; style?: 'fire' } {
  if (spellCombat?.impactColor) return { color: spellCombat.impactColor, style: spellCombat.impactStyle };
  const key = damageType?.toLowerCase();
  return (key && DAMAGE_TYPE_VISUAL[key]) || { color: '#e8e8e8' };
}

/**
 * Places a hidden trap on the battlefield (Snare) instead of resolving against creatures now —
 * shared by the normal in-combat cast path and the exploration-cast path (spells tagged
 * `combat.explorationCastable`, which skip the action-economy gate entirely — see the
 * combat:spell:cast handler below). The trap sits inert until checkTrapAt (shared with
 * dungeon-authored traps) fires when something later steps on its cell.
 */
async function placeTrapSpell(cid: string, char: Character, casterName: string, spell: Spell, originGx: number | undefined, originGy: number | undefined): Promise<void> {
  const combat = spell.combat;
  const dungeon = dungeonOf(cid, casterName);
  if (!dungeon || originGx === undefined || originGy === undefined) {
    logDebug(`[trap] placesTrap cast blocked — dungeon=${!!dungeon} originGx=${originGx} originGy=${originGy}`);
    return;
  }
  const spellAbility = spellcastingAbilityFor(char, spell.name);
  const dc = 8 + (char.proficiencyBonus ?? 2) + statMod(char.stats[spellAbility]) + dcBonusFor(getStateEngine(cid), char.id);
  const entity: DungeonEntity = {
    id: randomUUID(), type: 'trap', x: originGx, y: originGy, name: spell.name,
    discovered: false, hideDC: dc, placedBy: casterName,
    // The spell's own duration (Snare, Alarm: 8 hours) — the trap is gone when it runs out.
    ...(spellDurationSecs(spell) ? { expiresAtSecs: await getWorldTimeSecs(cid) + spellDurationSecs(spell)! } : {}),
    trap: {
      ...(combat?.trapMaxSize ? { maxTriggerSize: combat.trapMaxSize } : {}),
      ...(combat?.hooks?.length ? { hooks: combat.hooks } : {}),
      ...(combat?.save ? { save: { ability: combat.save.ability, dc, halfOnSave: combat.save.halfOnSave } } : {}),
      effects: combat?.onHit ?? [],
      ...(combat?.trapRadiusFt ? { radiusFt: combat.trapRadiusFt } : {}),
    },
  };
  dungeon.entities = [...dungeon.entities, entity];
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  const msg = { text: `${casterName} sets ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
  void postChat(cid, msg, [casterName]);
  console.log(`[trap] ${casterName} places ${spell.name} at (${originGx},${originGy}), DC${dc}`);
  logDebug(`[trap] ${casterName} places ${spell.name} at (${originGx},${originGy}), DC${dc}`);
}

/** Conjures a spell's `followingObject` spec at the caster's own token position (Tenser's Floating Disk) — see DungeonEntity.followsId. No-ops quietly if there's no dungeon or the caster has no placed token yet, same as placeTrapSpell. */
async function placeFollowingObject(cid: string, casterId: string, casterName: string, spec: NonNullable<Spell['combat']>['followingObject'], spell: Spell): Promise<void> {
  if (!spec) return;
  const dungeon = dungeonOf(cid, casterName);
  const pos = positionsOf(cid, casterName)[casterId] ?? positionsOf(cid, casterName)[casterName];
  if (!dungeon || !pos) return;

  const expiresAtSecs = await expiryOf(cid, spell);
  const entity: DungeonEntity = {
    id: randomUUID(), type: 'object', x: pos.gx, y: pos.gy, name: spec.name,
    discovered: true, followsId: casterName, leashFt: spec.leashFt, // a player's token is keyed by name (token:move), not by character id
    ...(expiresAtSecs !== undefined ? { expiresAtSecs } : {}),
  };
  dungeon.entities = [...dungeon.entities, entity];
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/**
 * Lays a hazard overlay over the area a spell was cast on (Entangle/Grease's `difficultTerrain`, Fog Cloud's `obscuresArea`, Create
 * Bonfire's fire) — every cell whose centre the spell's own template reaches (the shared `inArea` the targeting preview draws), so a
 * 20-foot-radius sphere is a disc of cells, not a square. Tagged with the spell so it ends with the caster's concentration
 * (clearHazardsOf), and pruned at its expiry round by pruneExpiredHazardCells (lifecycle.ts).
 */
function placeHazardCells(
  cid: string, origin: { gx: number; gy: number }, area: SpellArea,
  spec: { multiplier?: number | undefined; obscures?: boolean | undefined; durationRounds: number; saveEffect?: NonNullable<Dungeon['hazardCells']>[number]['saveEffect'] } | undefined, fight: Encounter,
  spell: { casterId: string; name: string }, visual?: NonNullable<Spell['combat']>['hazardVisual'],
): void {
  if (!spec) return;
  const dungeon = fightDungeon(cid, fight);
  if (!dungeon) return;
  const reach = Math.ceil(area.size / 5) + 1;
  const cx = Math.floor(origin.gx);
  const cy = Math.floor(origin.gy);
  const expiresOnRound = (fight.currentRound?.number ?? 1) + spec.durationRounds;
  const added: NonNullable<typeof dungeon.hazardCells> = [];
  for (let dx = -reach; dx <= reach; dx++) {
    for (let dy = -reach; dy <= reach; dy++) {
      const gx = cx + dx, gy = cy + dy;
      if (!inArea(area, origin.gx, origin.gy, origin.gx, origin.gy, gx + 0.5, gy + 0.5, false)) continue;
      added.push({
        gx, gy, multiplier: spec.multiplier, obscures: spec.obscures, saveEffect: spec.saveEffect, expiresOnRound, fightId: fight.id, spell,
        style: visual?.style, color: visual?.color, emission: visual?.emission,
      });
    }
  }
  dungeon.hazardCells = [...(dungeon.hazardCells ?? []), ...added];
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/** Returns Difficult Terrain cells inside the area to normal ground (Mold Earth's "cause the ground to become normal terrain"). Fog and other obscuring hazards are left alone. */
/** Removes the hazard cells in `area`: Difficult Terrain ('terrain', which leaves fog alone) or fog ('obscurement', which leaves ground alone). */
function clearHazardCells(cid: string, origin: { gx: number; gy: number }, area: SpellArea, fight: Encounter, kind: 'terrain' | 'obscurement' = 'terrain'): void {
  const dungeon = fightDungeon(cid, fight);
  if (!dungeon?.hazardCells?.length) return;
  const targeted = (h: NonNullable<Dungeon['hazardCells']>[number]) => kind === 'obscurement' ? !!h.obscures : !h.obscures && !!h.multiplier;
  const kept = dungeon.hazardCells.filter(h => !targeted(h) || !inArea(area, origin.gx, origin.gy, origin.gx, origin.gy, h.gx + 0.5, h.gy + 0.5, false));
  if (kept.length === dungeon.hazardCells.length) return;
  dungeon.hazardCells = kept;
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/**
 * True when the target is standing somewhere dark enough that seeing it clearly needs a sense
 * that works in darkness (PHB: no light + no darkvision imposes Disadvantage on the attack roll)
 * — false if a light source reaches the target's own cell (that always mitigates it, regardless
 * of the attacker's vision) or the attacker's senses reach that far. No wall-blocked line of
 * sight for either the light radius or the sense range — same distance-only simplification the
 * other range checks in this file already make (see hasHostileWithinMeleeRange).
 */
function targetBeyondAttackerVisionInDarkness(
  cid: string, char: Character,
  attackerGx: number, attackerGy: number, targetGx: number, targetGy: number,
): boolean {
  const dungeon = dungeonOf(cid, char.name);
  if ((dungeon ? illuminationAt(dungeon, targetGx, targetGy) : 1) > DARKVISION_THRESHOLD) return false;
  if (dungeon && litAt(dungeon, positionsOf(cid, char.name), targetGx, targetGy)) return false;

  const distFt = Math.max(Math.abs(attackerGx - targetGx), Math.abs(attackerGy - targetGy)) * 5;
  return !getSenses(char.species).some(s => s.rangeFt >= distFt);
}

/**
 * Spends `actorId`'s action to shake `targetId` out of a spell that says so (Sleep's Unconscious). They must be within
 * 5 feet of each other and the target must actually hold such an effect — nothing is spent otherwise.
 */
export async function resolveShake(cid: string, actorId: string, targetId: string): Promise<boolean> {
  const fight = fightOf(cid, actorId);
  const actor = fight?.findParticipant(actorId);
  const target = fight?.findParticipant(targetId);
  const sid = playerSocketIds.get(actorId);
  const refuse = (reason: string) => { if (sid) io.to(sid).emit('combat:attack:blocked', { reason }); return false; };
  if (!fight || !actor || !target || actor.isDown()) return false;
  const holds = getStateEngine(cid).getHooksOwnedBy(targetId, 'recurringDamage').filter((h): h is RecurringDamageHook => h instanceof RecurringDamageHook && h.endsIfShaken);
  if (!holds.length) return refuse(`${target.name} isn't under anything a shake would end`);
  const here = positionsOf(cid, tokenKey(actor))[tokenKey(actor)];
  const there = positionsOf(cid, tokenKey(target))[tokenKey(target)];
  if (!here || !there || Math.max(Math.abs(here.gx - there.gx), Math.abs(here.gy - there.gy)) * 5 > 5) return refuse(`${target.name} is out of reach`);
  if (!trySpendAction(cid, actorId, 'action')) return false;
  for (const hook of holds) await endSpellEarly(cid, hook);
  void postChat(cid, { text: `${actor.name} shakes ${target.name} awake.`, senderName: 'System', timestamp: Date.now() }, [actorId]);
  return true;
}

/**
 * Generic "use ability" action (AbilityDef) — Rage, Second Wind, Bardic Inspiration, ... — the
 * counterpart to resolvePlayerAttack/resolvePlayerSpellAttack for class features that spend a
 * RESOURCE_DEFS pool instead of a spell slot. Shared by the combat:ability:use socket event and an
 * aiControlled character's "Use Feature" tactic (combat/tactics/executionLoop.ts). Reuses the
 * spell pipeline's dice/apply helpers (rollApplicableHeal, applyHealingToPlayer, ...) against
 * onUse's EffectSpec list, rather than a parallel resolution path.
 */
export async function resolvePlayerAbilityUse(
  cid: string,
  { casterId, abilityKey, targetId, chosenItem, chosenAmount, cureCondition }: { casterId: string; abilityKey: string; targetId?: string | undefined; chosenItem?: string | undefined; chosenAmount?: number | undefined; cureCondition?: boolean | undefined },
): Promise<void> {
  const encounter = fightOf(cid, casterId);
  if (!encounter) return;

  const ability = ABILITY_DEFS[abilityKey];
  if (!ability) return;

  const char = await getCharacter(cid, casterId);
  if (!char || !ownsAbility(char, ability)) return;

  const casterParticipant = encounter.findParticipant(casterId);
  if (!casterParticipant || casterParticipant.isDead()) return;

  // 'self' abilities (Rage, Second Wind) apply to the caster; 'ally' ones (Bardic
  // Inspiration, Lay on Hands) need a real targetId naming who receives onUse/hooks.
  const rawTargetId = ability.target === 'self' ? casterId : targetId;
  if (!rawTargetId) return;
  const effectParticipant = ability.target === 'self' ? casterParticipant : encounter.findParticipant(rawTargetId);
  if (!effectParticipant || effectParticipant.isDead()) return;
  // The client sends a player's display NAME for an ally pick (Canvas's targeting loop keys
  // off `connected: Player[]`, which is names — see Dungeon.positions), not their character id.
  // findParticipant resolves either, but everything past this point (persisting HP,
  // registering a hook by owner) needs the real id, which only the resolved participant has.
  const effectId = effectParticipant.id;

  if (!trySpendAction(cid, casterId, ability.actionCost)) return;

  // Lay on Hands spends a chosen amount out of an HP pool rather than one fixed "use" —
  // trySpendResourceAmount is the variable-amount counterpart to trySpendResource. The cure
  // option spends a flat cureCost instead of an arbitrary heal amount (see AbilityDef.cureCost).
  const isCure = !!cureCondition && ability.cureCost !== undefined;
  const pool = ability.amountChoice ? resourceCurrent(char, ability.resourceKey) : 0;
  const spentAmount = ability.amountChoice
    ? (cureCondition && ability.cureCost !== undefined ? ability.cureCost : Math.max(1, Math.min(chosenAmount ?? pool, pool)))
    : 1;
  const nextResourceUses = ability.amountChoice
    ? (pool > 0 ? trySpendResourceAmount(char, ability.resourceKey, spentAmount) : undefined)
    : trySpendResource(char, ability.resourceKey);
  if (!nextResourceUses) {
    const sid = playerSocketIds.get(casterId);
    if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `No uses of ${ability.label} left` });
    return;
  }
  await updateCharacter(cid, casterId, fresh => ({ ...fresh, resourceUses: nextResourceUses }));
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: casterId, resourceUses: nextResourceUses });

  // Second Wind's "1d10 + Fighter level" reuses the ability-mod dice idiom (base die +
  // a flat number added once) with the caster's level standing in for an ability modifier —
  // resolveSpellDamageDice doesn't care what the number represents, only that it's added.
  const rolledHeal = rollApplicableHeal(ability.onUse, char.level ?? 1, 0, ability.addLevelToHeal ? char.level ?? 1 : 0);
  if (rolledHeal) {
    if (effectParticipant.isPlayer) applyHealingToPlayer(cid, effectParticipant, effectId, rolledHeal.total, ability.label);
    else if (effectParticipant.creature) applyHealingToCreature(cid, effectId, rolledHeal.total);
  }

  // Temp HP onUse (Adrenaline Rush) — same resolve-then-grant as a tempHp spell's cast path.
  const tempHpDice = resolveSpellDamageDice(ability.onUse.find(e => e.type === 'tempHp')?.scaling, char.level ?? 1, 0);
  if (tempHpDice && effectParticipant.isPlayer) grantTempHpToPlayer(cid, effectParticipant, rollDice(tempHpDice));

  // Adrenaline Rush's Dash — same movement grant the standard Dash action sends.
  if (ability.grantsDash) {
    const sid = playerSocketIds.get(casterId);
    if (sid) io.to(sid).emit('movement:granted', { ft: await dashFtFor(cid, char) });
  }

  // Lay on Hands: heal the chosen amount straight out of the pool — no dice, no scaling.
  // The cure option spends cureCost instead of healing, clearing Poisoned off the target.
  if (ability.amountChoice) {
    if (isCure) {
      await clearCondition(cid, effectId, 'Poisoned');
    } else if (effectParticipant.isPlayer) applyHealingToPlayer(cid, effectParticipant, effectId, spentAmount, ability.label);
    else if (effectParticipant.creature) applyHealingToCreature(cid, effectId, spentAmount);
  }

  // Self-buff or ally-buff hooks (Rage, Bardic Inspiration) — identical path a buff spell
  // (Mage Armor, Bless) already registers through; reactivating replaces rather than stacks.
  if (ability.hooks?.length) {
    const needsWorldTime = ability.hooks.some(h => h.duration.until === 'gameTime');
    await registerSpellHooks(getStateEngine(cid), ability.hooks, ability.label, {
      ownerId: effectId, casterId, casterLevel: char.level ?? 1, slotLevel: 0,
      currentRound: encounter.currentRound?.number ?? 1,
      currentWorldTimeSecs: needsWorldTime ? await getWorldTimeSecs(cid) : undefined,
    });
  }

  // Rage's damage-resistance hooks have no visible client state otherwise — drives the
  // "raging" token icon the same way combat:mark drives the marked-creature icon.
  if (abilityKey === 'rage') {
    toFight(encounter).emit('combat:raging', { targetId: effectId, targetName: effectParticipant.name, active: true });
  }

  // Tinker's Magic — a "pick a name from the list" ability grants that item to inventory
  // instead of running onUse/hooks (which are empty for it). See AbilityDef.itemChoices.
  let craftedItem: string | undefined;
  if (ability.itemChoices?.length && chosenItem && ability.itemChoices.includes(chosenItem)) {
    const item = {
      id: randomUUID(), type: 'consumable' as const, name: chosenItem,
      description: `Crafted with ${ability.label}. Vanishes at your next Long Rest.`,
      quantity: 1, effect: '', actionCost: 'action' as const, expiresOnLongRest: true,
    };
    await updateCharacter(cid, casterId, c => ({ ...c, inventory: [...(c.inventory ?? []), item] }));
    const sid = playerSocketIds.get(casterId);
    if (sid) io.to(sid).emit('character:inventory:add', [item]);
    craftedItem = chosenItem;
  }

  const msg = { text: `${casterParticipant.name} uses ${ability.label}${craftedItem ? ` to craft a ${craftedItem}` : ability.amountChoice ? (isCure ? ` on ${effectParticipant.name}, curing Poisoned` : ` on ${effectParticipant.name}, restoring ${spentAmount} HP`) : ability.target === 'ally' ? ` on ${effectParticipant.name}` : ''}.`, senderName: 'System', timestamp: Date.now() };
  void postChat(cid, msg, [casterId]);
}

/** A weapon attack's fixed to-hit lines (stat, proficiency, magic +N, Archery) and the stat behind them — the dice (Bless, Bane, Blade Ward) are the caller's, rolled or averaged. */
function weaponToHit(cid: string, char: Character, attackerId: string, weapon: Weapon, bonusSpell: Spell | undefined) {
  // Shillelagh — swaps Str/Dex for the caster's spellcasting ability modifier on this attack
  // and (if the spell's scaling die was resolved into the hook) the weapon's own damage die.
  const weaponOverride = (getStateEngine(cid).getHooksOwnedBy(attackerId, 'weaponAttackOverride') as WeaponAttackOverrideHook[]).find(h => h.appliesTo(weapon));
  const strMod = statMod(char.stats.str);
  const dexMod = statMod(char.stats.dex);
  const isMelee = weapon.range <= 10; // covers reach weapons (e.g. Whip, range 10) — next tier up is bows at 80+
  // Martial Arts' Dexterous Attacks: Dex-if-higher on Unarmed Strikes/Monk weapons, same as
  // Finesse — but gated on the full RAW condition (unarmored, shieldless, monk-weapons-only).
  const monkActive = monkMartialArtsActive(char);
  const useDex = !isMelee || ((weapon.isFinesse || (monkActive && isMonkWeapon(weapon))) && dexMod > strMod);
  // Dueling Fighting Style's "no other weapon" gate — a weapon (not shield/empty) in the
  // off-hand disqualifies it regardless of which hand is actually attacking.
  const offhandItem = char.inventory?.find(i => i.id === char.equipment?.offHand);
  const hasOffhandWeapon = !!offhandItem && isWeapon(offhandItem);
  // A spell-imbued thrown weapon (Magic Stone's pebbles) attacks and damages with the spell's casting ability too.
  const imbuedBy = weapon.properties?.find(p => p.startsWith(IMBUED_PREFIX))?.slice(IMBUED_PREFIX.length);
  const castSource = weaponOverride?.source ?? imbuedBy ?? (bonusSpell?.combat?.weaponUsesCastingAbility ? bonusSpell.name : undefined);
  // The source is the spell that set it (Shillelagh, Magic Stone) — cast with that spell's own class ability.
  const spellAbilityKey = spellcastingAbilityFor(char, castSource ?? '');
  // Pact of the Blade: proficient with the bonded weapon, and Charisma may stand in for Str/Dex.
  const pact = isPactWeapon(char, weapon);
  const usePactCha = pact && !castSource && statMod(char.stats.cha) > (useDex ? dexMod : strMod);
  const statBonus = castSource ? statMod(char.stats[spellAbilityKey]) : usePactCha ? statMod(char.stats.cha) : (useDex ? dexMod : strMod);
  const statName = castSource ? (STAT_FULL[spellAbilityKey.toUpperCase()] ?? spellAbilityKey) : usePactCha ? 'Charisma (Pact of the Blade)' : (useDex ? 'Dexterity' : 'Strength');
  const ability: AbilityKey = castSource ? spellAbilityKey : usePactCha ? 'cha' : useDex ? 'dex' : 'str';
  const charProf = char.proficiencyBonus ?? 2;
  const classWeaponProfs = effectiveWeaponProfs(char);
  const isProficient = pact || !!imbuedBy || weapon.properties?.some(p => classWeaponProfs.includes(p as 'simple' | 'martial'));
  const lines: RollModifier[] = [
    { label: castSource ? `${statName} (${castSource})` : statName, value: statBonus },
    ...(isProficient ? [{ label: 'Proficiency', value: charProf }] : []),
    ...(weapon.attackBonus ? [{ label: weapon.name, value: weapon.attackBonus }] : []),
    // Archery Fighting Style: +2 to attack rolls with ranged weapons.
    ...(char.fightingStyle === 'Archery' && !isMelee && !imbuedBy ? [{ label: 'Archery', value: 2 }] : []),
  ];
  return { weaponOverride, isMelee, monkActive, hasOffhandWeapon, imbuedBy, statBonus, statName, ability, charProf, lines };
}

type GridPos = { gx: number; gy: number } | undefined;
const feetApart = (a: GridPos, b: GridPos) => a && b ? Math.max(Math.abs(b.gx - a.gx), Math.abs(b.gy - a.gy)) * 5 : undefined;

/** Every Advantage/Disadvantage on a player's weapon attack bar a spent Heroic Inspiration. rollD20 cancels the two sides itself, so these are only the raw sources. */
function weaponModeSources(cid: string, char: Character, attackerId: string, attackerName: string, targetId: string, creature: Creature, weapon: Weapon, ability: AbilityKey, attackerPos: GridPos, targetPos: GridPos): RollModeSource[] {
  const isMelee = weapon.range <= 10;
  const inExtendedRange = !!(weapon.extendedRange && attackerPos && targetPos &&
    Math.max(Math.abs(targetPos.gx - attackerPos.gx), Math.abs(targetPos.gy - attackerPos.gy)) > Math.floor(weapon.range / 5));
  // Faerie Fire's outline, Guiding Bolt's guiding light — advantage on attacks against this
  // target has to be decided before the die is rolled, too early for the hook trigger chain.
  const obscured = !!(attackerPos && targetPos && isLineObscured(cid, attackerName, attackerPos.gx, attackerPos.gy, targetPos.gx, targetPos.gy));
  // Ranged weapon, hostile breathing down your neck — PHB Disadvantage rule, not a melee-only concern.
  const rangedThreatened = !isMelee && !!attackerPos && hasHostileWithinMeleeRange(cid, attackerId, attackerPos.gx, attackerPos.gy);
  // Can't see the target clearly — dark, no light reaching them, and no sense that works in
  // darkness reaches that far. Monster attackers aren't checked here — EnemyStatBlock carries
  // no senses data, so there's nothing to gate on (see targetBeyondAttackerVisionInDarkness).
  const inDarkness = !!attackerPos && !!targetPos && targetBeyondAttackerVisionInDarkness(cid, char, attackerPos.gx, attackerPos.gy, targetPos.gx, targetPos.gy);
  return [
    ...conditionModeSources(char, 'attack', ability), ...targetModeSources(creature, fightOf(cid, attackerId)?.findParticipant(targetId), feetApart(attackerPos, targetPos)),
    ...(inExtendedRange ? [dis('Long range')] : []), ...(obscured ? [dis('Obscured')] : []), ...(rangedThreatened ? [dis('Hostile within 5 ft')] : []),
    ...(inDarkness ? [dis("Can't see target")] : []), ...hookAttackModeSources(getStateEngine(cid), attackerId, targetId, 'weapon'),
    ...grappleAttackSources({ ...char, id: attackerId }, { id: targetId, conditions: creature.conditions }),
  ];
}

/** Every Advantage/Disadvantage on a player's spell attack. */
function spellModeSources(cid: string, char: Character, casterId: string, casterName: string, targetId: string, creature: Creature, casterPos: GridPos, targetPos: GridPos): RollModeSource[] {
  const obscured = !!(casterPos && targetPos && isLineObscured(cid, casterName, casterPos.gx, casterPos.gy, targetPos.gx, targetPos.gy));
  return [
    ...conditionModeSources(char, 'attack'), ...targetModeSources(creature, fightOf(cid, casterId)?.findParticipant(targetId), feetApart(casterPos, targetPos)),
    ...(obscured ? [dis('Obscured')] : []), ...hookAttackModeSources(getStateEngine(cid), casterId, targetId, 'spell'),
  ];
}

/**
 * The hover's hit chance, from the same lines and sources the real roll uses (above): the to-hit bonus with every
 * die (Bless, Bane, Blade Ward) at its average, the target's AC now (acModifier hooks and cover) and for each part,
 * and the d20 mode. Nothing is spent, rolled or used up. Undefined when it isn't an attack roll on a creature.
 */
/** Shoves `targetId` `ft` feet straight away from the attacker, stopping at walls, shut doors and creatures (Tavern Brawler, Push). */
function pushAway(cid: string, attackerName: string, targetId: string, ft: number): void {
  const positions = positionsOf(cid, attackerName);
  const from = positions[attackerName], at = positions[targetId];
  if (!from || !at) return;
  const dungeon = dungeonOf(cid, attackerName);
  const moved = resolveForcedMovement(
    dungeon?.cells, takenCells(fightOf(cid, targetId), positions, targetId), at.gx, at.gy, from.gx, from.gy, ft, 'push',
    dungeon ? closedDoorCells(dungeon, { forMovement: true }) : undefined, cellsOfId(cid, targetId),
  );
  if (moved.gx === at.gx && moved.gy === at.gy) return;
  positions[targetId] = moved;
  toDungeonOf(cid, targetId).emit('token:moved', { tokenId: targetId, gx: moved.gx, gy: moved.gy });
}

/** Nick (Weapon Mastery): the off-hand swing is part of the Attack action when either hand's weapon is a mastered Nick weapon. */
function nickWielded(char: Character, offhand: Weapon): boolean {
  const main = char.inventory?.find(i => i.id === char.equipment?.mainHand);
  return activeMastery(char, offhand) === 'Nick' || (!!main && isWeapon(main) && activeMastery(char, main) === 'Nick');
}

/** Cleave's second creature: standing, not the first, within 5 ft of it, and within the attacker's reach. */
const cleavable = (cid: string, attackerId: string, firstId: string, e: { id: string; isDead(): boolean }, weapon: Weapon) =>
  !e.isDead() && e.id !== firstId && withinFt(cid, e.id, firstId, 5) && withinFt(cid, attackerId, e.id, weapon.range);

/** A player's Cleave swing (Weapon Mastery), picked from the HUD after a Cleave weapon's hit: free, once a turn, no ability modifier to damage. */
export async function resolveCleave(cid: string, { attackerId, attackerName, targetId }: { attackerId: string; attackerName: string; targetId: string }): Promise<void> {
  const encounter = fightOf(cid, attackerId);
  const attacker = encounter?.findParticipant(attackerId);
  const target = encounter?.findCreature(targetId);
  const from = attacker?.cleaveFrom;
  // The swing is the main-hand Cleave weapon's, read from the server's copy — never the payload's.
  const char = await getCharacter(cid, attackerId);
  const main = char?.inventory?.find(i => i.id === char.equipment?.mainHand);
  const weapon = char && main && isWeapon(main) && activeMastery(char, main) === 'Cleave' ? main : undefined;
  const refuse = (reason: string) => {
    const sid = playerSocketIds.get(attackerId);
    if (sid) io.to(sid).emit('combat:attack:blocked', { reason });
  };
  // cleaveFrom only clears at the attacker's next turn start, so it's only good on their own turn.
  if (!attacker || !from || attacker.cleaveUsed || !weapon || encounter?.currentActor?.id !== attackerId) return refuse('No Cleave to make');
  if (!target || !cleavable(cid, attackerId, from, target, weapon)) return refuse('Cleave needs a second creature within 5 feet of the first and within your reach');
  attacker.cleaveUsed = true;
  attacker.cleaveFrom = undefined;
  emitResources(cid, attacker);
  await masteryLine(cid, attackerId, `Cleave: ${attackerName}'s ${weapon.name} carries on into ${target.name}.`);
  await resolvePlayerAttack(cid, { attackerId, attackerName, targetId, weapon, actionType: 'action' }, { cleave: true });
}

const masteryLine = (cid: string, attackerId: string, text: string) => postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [attackerId]);

/**
 * Weapon Mastery on a hit (shared/rules/weaponMastery.ts): what the weapon's property does to the target. A Cleave is
 * offered to the player (cleaveFrom, swung by resolveCleave); with autoCleave (an AI-run hero, no one to pick) it returns
 * the creature the Cleave carries on to, for the caller to swing at once this attack is done. Graze is the miss's
 * (graze); Nick is the action cost's (nickWielded).
 */
async function masteryOnHit(cid: string, a: {
  char: Character; attackerId: string; attackerName: string; targetId: string; creature: Creature; weapon: Weapon;
  mastery: WeaponMastery; statBonus: number; charProf: number; damage: number; isMelee: boolean; cleave: boolean; autoCleave: boolean;
}): Promise<string | undefined> {
  const { char, attackerId, attackerName, targetId, creature, weapon, mastery, statBonus, charProf, damage } = a;
  const encounter = fightOf(cid, attackerId);
  const engine = getStateEngine(cid);
  const hookCtx = { ownerId: targetId, casterId: attackerId, casterLevel: char.level ?? 1, slotLevel: 0, currentRound: encounter?.currentRound?.number ?? 1 };
  if (mastery === 'Cleave') {
    // A second creature within 5 ft of the first and within the attacker's reach. A player picks it from the HUD; an AI-run
    // hero takes the first standing one.
    const attacker = encounter?.findParticipant(attackerId);
    if (a.cleave || !a.isMelee || !encounter || !attacker || attacker.cleaveUsed) return undefined;
    const next = encounter.enemies.find(e => cleavable(cid, attackerId, targetId, e, weapon));
    if (!next) return undefined;
    if (!a.autoCleave) {
      attacker.cleaveFrom = targetId;
      emitResources(cid, attacker);
      return undefined;
    }
    attacker.cleaveUsed = true;
    await masteryLine(cid, attackerId, `Cleave: ${attackerName}'s ${weapon.name} carries on into ${next.name}.`);
    return next.id;
  }
  if (creature.isDead()) return undefined;
  if (mastery === 'Push' && CREATURE_SIZES.indexOf(creature.size ?? 'Medium') <= CREATURE_SIZES.indexOf('Large')) {
    pushAway(cid, attackerName, targetId, 10);
    await masteryLine(cid, attackerId, `Push: ${creature.name} is driven back 10 feet.`);
  } else if (mastery === 'Sap') {
    await registerSpellHooks(engine, [{ type: 'grantAdvantage', self: true, disadvantage: true, consumeOnUse: true, duration: { until: 'startOfCasterNextTurn' } }], 'Sap', hookCtx);
    await masteryLine(cid, attackerId, `Sap: ${creature.name} has Disadvantage on its next attack roll.`);
  } else if (mastery === 'Slow' && damage > 0) {
    // One source name, so a second Slow hit replaces the first rather than stacking.
    await registerSpellHooks(engine, [{ type: 'speedModifier', bonusFt: -10, duration: { until: 'startOfCasterNextTurn' } }], 'Slow', hookCtx);
    await masteryLine(cid, attackerId, `Slow: ${creature.name}'s Speed drops by 10 feet.`);
  } else if (mastery === 'Topple') {
    const dc = 8 + statBonus + charProf;
    const { saved, breakdown } = await rollSavingThrow(cid, targetId, 'con', dc);
    emitCombatRoll(cid, targetId, { actorName: creature.name, label: 'CON save vs Topple', dc, success: saved, breakdown });
    if (!saved) {
      await applyCondition(cid, targetId, 'Prone');
      await masteryLine(cid, attackerId, `Topple: ${creature.name} is knocked Prone.`);
    }
  } else if (mastery === 'Vex' && damage > 0) {
    await registerSpellHooks(engine, [{ type: 'grantAdvantage', self: true, markedTargetOnly: true, consumeOnUse: true, duration: { until: 'endOfOwnerNextTurn' } }],
      `Vex (${creature.name})`, { ...hookCtx, ownerId: attackerId, markedTargetId: targetId });
    await masteryLine(cid, attackerId, `Vex: ${attackerName} has Advantage on their next attack against ${creature.name}.`);
  }
  return undefined;
}

/** Graze (Weapon Mastery): a miss still deals the attack's ability modifier in the weapon's damage type — resistances apply, on-hit riders don't. */
async function graze(cid: string, char: Character, attackerId: string, targetId: string, targetName: string, weapon: Weapon, amount: number): Promise<void> {
  const engine = getStateEngine(cid);
  const ctx = await engine.trigger('beforeDamage', { sourceId: attackerId, targetId, targetName, amount, damageType: weaponDamageType(char, weapon), sourceName: `${weapon.name} (Graze)`, missed: true });
  const dealt = Math.max(0, ctx.amount);
  await applyDamageToCreature(cid, targetId, dealt, { sourceId: attackerId, damageType: ctx.damageType });
  await engine.trigger('afterDamage', ctx);
  await masteryLine(cid, attackerId, `Graze: the miss still catches ${targetName} for ${dealt}${ctx.damageType ? ` ${ctx.damageType}` : ''} damage.`);
}

export async function previewPlayerAttack(cid: string, attackerId: string, attackerName: string, p: AttackPreviewRequest): Promise<AttackPreview | undefined> {
  const encounter = fightOf(cid, attackerId);
  const creature = encounter?.findCreature(p.targetId);
  const char = await getCharacter(cid, attackerId);
  if (!encounter || !creature || creature.isDead() || !char) return;
  const engine = getStateEngine(cid);
  const positions = positionsOf(cid, attackerName);
  const from = positions[attackerName] ?? positions[attackerId];
  const to = positions[p.targetId];
  let fixed: RollModifier[];
  let sources: RollModeSource[];
  let cover = coverFrom(cid, attackerName, p.targetId);
  if (p.kind === 'weapon') {
    const hit = weaponToHit(cid, char, attackerId, p.weapon, p.bonusSpell);
    fixed = hit.lines;
    sources = [...weaponModeSources(cid, char, attackerId, attackerName, p.targetId, creature, p.weapon, hit.ability, from, to), ...(p.useInspiration ? [adv('Heroic Inspiration')] : [])];
  } else {
    if (p.spell.combat?.resolution !== 'attack') return;
    const ability = spellcastingAbilityFor(char, p.spell.name);
    fixed = [{ label: ability, value: statMod(char.stats[ability]) }, { label: 'Proficiency', value: char.proficiencyBonus ?? 2 }];
    sources = spellModeSources(cid, char, attackerId, attackerName, p.targetId, creature, from, to);
    if (p.spell.combat.ignoresCover && cover !== 'total') cover = 'none';
  }
  const bonus = sumModifiers([...fixed, ...averageAttackDice(engine, attackerId, p.targetId), ...exhaustionLine(char)]);
  const ac = creature.ac + COVER_BONUS[cover] + (engine.getHooksOwnedBy(p.targetId, 'acModifier') as AcModifierHook[]).reduce((sum, h) => sum + h.value, 0);
  const { mode } = rollD20(sources);
  return { targetId: p.targetId, bonus, ac, parts: Object.fromEntries(creature.parts.map(part => [part.name, ac + part.acMod])), mode, cover };
}

export async function resolvePlayerAttack(
  campaignId: string,
  { attackerId, attackerName, targetId, weapon, bonusSpell, bonusSpellDamageType, bonusSpellSlotLevel, isOffhand, actionType, useInspiration, unarmedMode, targetPart }: {
    attackerId: string; attackerName: string; targetId: string; weapon: Weapon; bonusSpell?: Spell; bonusSpellDamageType?: string; bonusSpellSlotLevel?: number; isOffhand?: boolean; actionType?: 'action' | 'bonusAction'; useInspiration?: boolean; unarmedMode?: UnarmedMode;
    /** A targeted attack's body part (combat/bodyParts.ts): harder to hit by the part's AC modifier, and the damage runs it down too. */
    targetPart?: string | undefined;
  },
  /**
   * Server-only, never from the socket. cleave: the free swing Cleave makes off a hit — no action spent, no positive
   * ability modifier to its damage. autoCleave: an AI-run hero's Cleave swings at once rather than waiting on the HUD.
   */
  { cleave = false, autoCleave = false }: { cleave?: boolean; autoCleave?: boolean } = {},
): Promise<{ hit: boolean } | undefined> {
      const cid = campaignId;
      const encounter = fightOf(cid, attackerId);
      if (!encounter) return;

      const char = await getCharacter(cid, attackerId);
      const creature = encounter.findCreature(targetId);
      if (!char || !creature || creature.isDead()) return;
      // Only a weapon in hand (or an Unarmed Strike) attacks, and with the server's copy of it — never the payload's stats.
      const held = weapon.id === 'unarmed-strike' ? unarmedStrikeFor(char)
        : [char.equipment?.mainHand, char.equipment?.offHand].includes(weapon.id) ? char.inventory?.find(i => i.id === weapon.id) : undefined;
      if (!held || !isWeapon(held)) {
        const sid = playerSocketIds.get(attackerId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `You aren't holding ${weapon.name}` });
        return;
      }
      weapon = held;
      // Unarmed Strike's Grapple/Shove options replace the attack roll with the target's save.
      if (weapon.id === 'unarmed-strike' && unarmedMode && unarmedMode !== 'damage') {
        await resolveUnarmedSpecial(cid, char, targetId, unarmedMode);
        return;
      }
      // Cover (2024 PHB): Half +2 / Three-Quarters +5 AC; Total can't be attacked directly. Refused before anything is spent.
      const cover = coverFrom(cid, attackerName, targetId);
      if (cover === 'total') {
        const sid = playerSocketIds.get(attackerId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${creature.name} has total cover` });
        return;
      }
      const part = findPart(creature.parts, targetPart);
      const creatureAc = creature.ac + COVER_BONUS[cover] + (part?.acMod ?? 0);
      if (charmerIds(cid, attackerId).includes(targetId)) {
        const sid = playerSocketIds.get(attackerId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `You can't attack ${creature.name} — you're charmed by them` });
        return;
      }
      // A smite rides on a Melee weapon or Unarmed Strike (2024 PHB). A thrown Melee weapon is still one; a Ranged
      // (ammunition) weapon is not. Refused before anything is spent.
      if (bonusSpell?.combat?.requiresMeleeHit && isRangedWeapon(weapon)) {
        const sid = playerSocketIds.get(attackerId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${bonusSpell.name} needs a Melee weapon or an Unarmed Strike` });
        return;
      }
      const inspirationSpent = await trySpendHeroicInspiration(cid, attackerId, char, useInspiration);

      // Two-Weapon Fighting: the off-hand attack costs the bonus action instead of the action.
      // An ordinary attack costs the action; a bundled Bonus Action spell (a smite) costs the bonus action on top.
      // Spent before ammunition is deducted so a blocked attack cannot silently eat an arrow.
      // isOffhand alone used to double as "spend bonus action" — that broke once Monk's bonus
      // punch needed a bonus-action cost WITHOUT the offhand ability-mod suppression below.
      // actionType (already on the client's targeting payload) is the real cost signal now;
      // isOffhand stays for offhandStatBonus only.
      // Weapon Mastery: a Cleave swing rides on the hit that made it, and a Nick off-hand swing is part of the Attack
      // action rather than a Bonus Action (once a turn, after that Attack action).
      const attacker = encounter.findParticipant(attackerId);
      if (cleave && encounter.cinematic) return;
      // Light property (2024 PHB): the off-hand swing needs a Light weapon in each hand (offhandAttackFor) and comes
      // after taking the Attack action this turn. Refused before anything is spent.
      if (!cleave && isOffhand && actionType === 'bonusAction') {
        const reason = offhandAttackFor(char)?.weapon.id !== weapon.id ? 'Two-weapon fighting needs a Light weapon in each hand'
          : !attacker?.attackActionTaken ? 'Take the Attack action first — the off-hand attack follows it' : undefined;
        if (reason) {
          const sid = playerSocketIds.get(attackerId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason });
          return;
        }
      }
      const nick = !cleave && !encounter.cinematic && isOffhand && actionType === 'bonusAction' && !!attacker?.attackActionTaken && !attacker.nickUsed && nickWielded(char, weapon);
      if (nick && attacker) { attacker.nickUsed = true; emitResources(cid, attacker); }
      else if (!cleave && !trySpendAction(cid, attackerId, actionType === 'bonusAction' ? 'bonusAction' : 'action')) return;
      const castsWithAction = !!bonusSpell && actionCostFromCastingTime(bonusSpell.castingTime) === 'action'; // Booming Blade is the Magic action, not Attack
      if (!cleave && actionType !== 'bonusAction' && !castsWithAction && attacker) attacker.attackActionTaken = true;
      // Booming Blade / Green-Flame Blade are cast with an Action and the attack IS that action; a
      // smite is a Bonus Action spell, so it adds one on top.
      if (bonusSpell && actionCostFromCastingTime(bonusSpell.castingTime) === 'bonusAction' && !trySpendAction(cid, attackerId, 'bonusAction')) return;

      if (weapon.ammoSlug) {
        const ammo = char.inventory?.find(i => isAmmunition(i) && i.usableBySlug === weapon.ammoSlug && i.quantity > 0);
        if (!ammo) {
          const sid = playerSocketIds.get(attackerId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: 'No arrows left' });
          return;
        }
        const quantity = ammo.quantity - 1;
        await updateCharacter(cid, attackerId, c => ({
          ...c,
          inventory: quantity > 0
            ? (c.inventory ?? []).map(i => i.id === ammo.id ? { ...i, quantity } : i)
            : (c.inventory ?? []).filter(i => i.id !== ammo.id),
        }));
        const sid = playerSocketIds.get(attackerId);
        if (sid) io.to(sid).emit('character:inventory:remove', { itemId: ammo.id, quantity: Math.max(0, quantity) });
      }

      // "Whether the attack hits or misses, the spell then ends on the stone": one imbued pebble is spent per throw.
      if (weapon.properties?.some(p => p.startsWith(IMBUED_PREFIX)) && !weapon.properties.includes(IMBUED_REUSABLE)) {
        const held = char.inventory?.find(i => i.id === weapon.id);
        const left = (held?.quantity ?? 1) - 1;
        await updateCharacter(cid, attackerId, c => ({
          ...c,
          inventory: left > 0 ? (c.inventory ?? []).map(i => i.id === weapon.id ? { ...i, quantity: left } : i) : (c.inventory ?? []).filter(i => i.id !== weapon.id),
        }));
        const sid = playerSocketIds.get(attackerId);
        if (sid) io.to(sid).emit('character:inventory:remove', { itemId: weapon.id, quantity: Math.max(0, left) });
      }

      await breakSanctuaryOn(cid, attackerId);
      await endHostilityCharms(cid, attackerId); // an attack roll ends Friends
      await endTethersOnCasterTargets(cid, attackerId, [targetId]); // …and a Compelled Duel, unless it's against the duelled creature

      // True Strike: the swing's own damage may be Radiant instead of the weapon's type.
      const bonusWeaponDamageType = bonusSpell?.combat?.weaponDamageTypeOptions?.includes(bonusSpellDamageType ?? '') && bonusSpellDamageType !== WEAPON_TYPE_PICK ? bonusSpellDamageType : undefined;
      const { weaponOverride, isMelee, monkActive, hasOffhandWeapon, imbuedBy, statBonus, statName, ability, charProf, lines } = weaponToHit(cid, char, attackerId, weapon, bonusSpell);
      const mastery = activeMastery(char, weapon);
      let cleaveTo: string | undefined;
      // Bless/Bane — rerolled fresh against every attack, not fixed at cast time (see RollModifierHook).
      // Bardic Inspiration's single die is unregistered the moment it's summed in (consumeOnUse).
      const toHitLines: RollModifier[] = [
        ...lines,
        ...attackRollMods(getStateEngine(cid), attackerId),
        ...bladeWardPenalty(cid, targetId),
        ...exhaustionLine(char),
      ];
      const attackBonus = sumModifiers(toHitLines);

      const positions = positionsOf(cid, attackerName);
      const attackerPos = positions[attackerName];
      const targetPos = positions[targetId];
      const engine = getStateEngine(cid);
      let breakdown = withModifiers(rollD20([
        ...weaponModeSources(cid, char, attackerId, attackerName, targetId, creature, weapon, ability, attackerPos, targetPos),
        inspirationSpent && adv('Heroic Inspiration'),
      ], char), toHitLines);
      let roll = keptDie(breakdown);
      await revealHidden(cid, attackerId); // the swing keeps the Hide's Invisible Advantage; the Hide ends once it is rolled
      const atkCtx = await engine.trigger('afterAttackRoll', await engine.trigger('beforeAttackRoll', {
        attackerId, attackerName,
        targetId, targetName: creature.name,
        targetIsPlayer: false,
        attackKind: 'weapon', sourceName: weapon.name,
        d20: roll,
        attackBonus,
        ac: creatureAc,
        total: roll + attackBonus,
        hit: resolveHit(roll, attackBonus, creatureAc),
      }));
      if (encounter.ended) return;

      // Re-derived from the context rather than the pre-hook locals — see CONTEXT MUTATION in
      // shared/types/combat-hooks.ts.
      let total = atkCtx.total = atkCtx.d20 + atkCtx.attackBonus;
      let hit = atkCtx.hit = resolveHit(atkCtx.d20, atkCtx.attackBonus, atkCtx.ac);
      let isCrit = atkCtx.d20 === 20;
      breakdown = reconcile(breakdown, atkCtx.d20, atkCtx.attackBonus);

      // Origin feat Lucky, retroactive: the miss is known now — offer a Luck Point spend to
      // reroll before damage/narration commit to it (replaces the old pre-roll HUD toggle).
      if (!hit) {
        const rerolled = await offerLuckAttackReroll(cid, attackerId, attackerName, weapon.name, creature.name, atkCtx.total, atkCtx.ac);
        if (rerolled !== null && !encounter.ended) {
          roll = atkCtx.d20 = rerolled;
          breakdown = reconcile(breakdown, rerolled, atkCtx.attackBonus);
          total = atkCtx.total = rerolled + atkCtx.attackBonus;
          hit = atkCtx.hit = resolveHit(rerolled, atkCtx.attackBonus, atkCtx.ac);
          isCrit = rerolled === 20;
        }
      }
      // An untargeted hit still lands somewhere: a random part takes the damage alongside the body, and the prose names it.
      const struck = hit ? partStruck(creature.parts, part) : part;
      const wasBroken = struck?.broken ?? false; // so the flavour line can tell a hit that breaks it from one that doesn't

      let damage: number | undefined;
      let damageRoll: number | undefined;
      let damageStatBonus: number | undefined;
      let critRolls: number[] | undefined;
      let resistances: DamageContext['resistances'];
      let bonus: { spellName: string; damageType: string | undefined; total: number } | undefined;
      if (hit) {
        // Martial Arts Die: rolled in place of the weapon's own damage on Unarmed Strikes/Monk
        // weapons while active — takes priority over the weapon's own die, but a spell effect
        // (Shillelagh via weaponOverride) still wins over both.
        const damageFormula = weaponOverride?.damageDie
          ?? (monkActive && isMonkWeapon(weapon) ? martialArtsDie(monkLevel(char)) : weapon.damage);
        // Great Weapon Fighting: reroll 1s and 2s once on two-handed/versatile melee weapons.
        const usesGwf = isMelee && char.fightingStyle === 'Great Weapon Fighting' &&
          (weapon.twoHanded || weapon.properties?.includes('versatile'));
        // Tavern Brawler: the unarmed strike's damage die can be rerolled once if it comes up 1.
        const usesTavernBrawlerReroll = weapon.id === 'unarmed-strike' && hasOriginFeat(char, 'Tavern Brawler');
        const rollDamageDie = (f: string) => usesGwf ? rollDiceRerollLow(f)
          : usesTavernBrawlerReroll ? rollDiceRerollLow(f, 1)
          : rollDice(f);
        // Savage Attacker: once per turn, roll the weapon's damage dice twice and keep the higher
        // total — capped via the attacker's Participant flag, cleared at the start of their turn.
        const attackerParticipant = encounter.findParticipant(attackerId);
        const usesSavageAttacker = hasOriginFeat(char, 'Savage Attacker') && !attackerParticipant?.savageAttackerUsed;
        // Crit: roll the (Savage-Attacker-adjusted) dice pool twice and sum — 5e doubles dice, not the flat bonus.
        const rollPool = (f: string) => usesSavageAttacker
          ? Math.max(rollDamageDie(f), rollDamageDie(f))
          : rollDamageDie(f);
        const houseRules = await getHouseRules(cid);
        if (isCrit) ({ total: damageRoll, critRolls } = rollCritDamage(damageFormula, !!houseRules.perkinsCrit, rollPool));
        else damageRoll = rollPool(damageFormula);
        if (usesSavageAttacker && attackerParticipant) attackerParticipant.savageAttackerUsed = true;
        // Two-Weapon Fighting: the off-hand attack skips the ability-mod damage bonus unless the
        // attacker has the Two-Weapon Fighting style.
        const offhandStatBonus = !isOffhand || char.fightingStyle === 'Two-Weapon Fighting';
        // A spell-imbued weapon adds the casting modifier to damage only if the spell says so (Magic Stone yes, Produce Flame no).
        // A magic weapon's +N (2024 PHB) adds to its damage as well as the attack roll — folded into the flat bonus.
        // Cleave's extra swing adds the ability modifier only when it's negative.
        const cleaveDropsMod = cleave && statBonus > 0;
        damageStatBonus = (offhandStatBonus && !cleaveDropsMod && (!imbuedBy || weapon.properties.includes(IMBUED_PLUS_MOD)) ? statBonus : 0) + (weapon.attackBonus || 0);
        damage = damageRoll + damageStatBonus;

        // Divine-Smite-style bonus damage, evaluated against this actual target so appliesIf
        // (vs Fiend/Undead, ...) can gate it. Either bundled directly onto this attack (the
        // client sends both action + bonus action together for one-shot Instantaneous smites),
        // or queued earlier by a separate cast (Divine Favor/Zephyr Strike-style duration buffs).
        // The swing carries a spell either way: bundled into it by the client (bonusSpell — Booming
        // Blade, Green-Flame Blade, Divine Smite) or queued by an earlier cast (Searing Smite).
        // A bundled leveled spell (Divine Smite) is cast at the slot level the client picked and spends
        // that slot now, on the hit — a miss costs nothing, same as casting it after the hit is known.
        const queued = pendingWeaponBonuses.get(cid);
        if (bonusSpell || queued?.[attackerId]) {
          const bonuses = queued;
          const bonusSlot = Math.max(bonusSpell?.level ?? 0, bonusSpellSlotLevel ?? 0);
          let pending = bonusSpell ? pendingBonusFor(char, bonusSpell, bonusSlot) : bonuses?.[attackerId];
          if (pending?.requiresMeleeHit && isRangedWeapon(weapon)) pending = undefined; // an armed smite waits for a Melee weapon hit
          if (pending?.requiresRangedHit && !isRangedWeapon(weapon)) pending = undefined; // Hail of Thorns waits for a Ranged one
          if (pending?.validOnRound !== undefined && !bonusSpell) {
            // Absorb Elements: only on the owner's own turn in the round it names; once that round is over it is spent.
            const round = encounter.currentRound?.number ?? 1;
            if (round > pending.validOnRound) { delete bonuses![attackerId]; pending = undefined; }
            else if (round < pending.validOnRound || encounter.currentActor?.id !== attackerId) pending = undefined;
          }
          if (bonusSpell && bonusSpell.level >= 1) {
            const refusal = await trySpendSpellCast(cid, attackerId, char, bonusSlot, bonusSpell.name);
            if (refusal) {
              const sid = playerSocketIds.get(attackerId);
              if (sid) io.to(sid).emit('combat:attack:blocked', { reason: refusal });
              pending = undefined;
            }
          }
          if (pending?.chargeOnHit && !bonusSpell) {
            const refusal = await trySpendSpellCast(cid, attackerId, char, pending.slotLevel, pending.spellName);
            if (refusal) {
              const sid = playerSocketIds.get(attackerId);
              if (sid) io.to(sid).emit('combat:attack:blocked', { reason: refusal });
              delete bonuses![attackerId];
              pending = undefined;
            }
          }
          if (pending) {
            if (!bonusSpell) delete bonuses![attackerId];
            toFight(encounter).emit('combat:effect:aura:end', { casterId: attackerId, casterName: attackerName });
            if (pending.impactColor) {
              toFight(encounter).emit('combat:effect:impact', { targetId, targetName: creature.name, color: pending.impactColor, style: pending.impactStyle });
            }
            // Save rolled once (if this spell has one) and reused below to gate damage,
            // secondary effects, and hooks alike — Hail of Thorns' damage is itself save-gated
            // (halfOnSave true, via each damage effect's own `gatedBySave`), unlike
            // Thunderous/Wrathful Smite where the save only gates a secondary condition and the
            // weapon-bonus damage always lands in full (no effect there sets gatedBySave).
            let saved = false;
            let dc = 0;
            if (pending.save) {
              const casterAbility = spellcastingAbilityFor(char, pending.spellName);
              dc = 8 + charProf + statMod(char.stats[casterAbility]) + dcBonusFor(getStateEngine(cid), attackerId);
              // "A Large or larger creature has Advantage on this save" (Ensnaring Strike).
              const bigEnough = !!pending.saveAdvantageIfSize && CREATURE_SIZES.indexOf(creature.size ?? 'Medium') >= CREATURE_SIZES.indexOf(pending.saveAdvantageIfSize);
              const { saved: s, roll: saveRoll, bonus: saveBonus, total: saveTotal, breakdown: saveBreakdown } =
                await rollSavingThrow(cid, targetId, pending.save.ability, dc, effectConditions(pending.effects, pending.hooks), bigEnough ? [adv(`${pending.saveAdvantageIfSize} or larger`)] : []);
              saved = s;
              console.log(`[bundled-smite] ${creature.name} save vs ${pending.spellName} DC${dc}: d20=${saveRoll}${fmtMod(saveBonus)}=${saveTotal} — ${saved ? 'SAVE' : 'FAIL'}`);
              emitCombatRoll(cid, targetId, { actorName: creature.name, label: `${pending.save.ability.toUpperCase()} save vs ${pending.spellName}`, dc, success: saved, breakdown: saveBreakdown });
            }

            const ungatedDamage = pending.effects.filter(e => e.type === 'damage' && !e.gatedBySave);
            const gatedDamage = pending.effects.filter(e => e.type === 'damage' && e.gatedBySave);
            // A critical hit doubles the smite's dice too (the second pass maxed under Perkins Crit).
            const critExtra = (r: { formula: string } | undefined, again: () => { total: number } | undefined) =>
              !isCrit || !r ? 0 : houseRules.perkinsCrit ? maxDiceValue(r.formula) : (again()?.total ?? 0);
            const rolled = rollApplicableDamage(ungatedDamage, creature.creatureType, pending.casterLevel, pending.slotLevel);
            let bonusTotal = (rolled?.total ?? 0) + critExtra(rolled, () => rollApplicableDamage(ungatedDamage, creature.creatureType, pending.casterLevel, pending.slotLevel));
            let bonusType = rolled?.damageType;
            if (gatedDamage.length && (!pending.save || !saved || pending.save.halfOnSave)) {
              const gatedRolled = rollApplicableDamage(gatedDamage, creature.creatureType, pending.casterLevel, pending.slotLevel);
              if (gatedRolled) {
                const gatedTotal = gatedRolled.total + critExtra(gatedRolled, () => rollApplicableDamage(gatedDamage, creature.creatureType, pending.casterLevel, pending.slotLevel));
                bonusTotal += saved ? Math.floor(gatedTotal / 2) : gatedTotal;
                bonusType ??= gatedRolled.damageType;
              }
            }
            if (rolled || gatedDamage.length) {
              bonus = { spellName: pending.spellName, damageType: bonusType, total: bonusTotal };
              damage += bonusTotal;
            }

            if (pending.splashRadiusFt && gatedDamage.length && pending.save) {
              await resolveSplashAoE(
                cid, attackerId, attackerName, pending.spellName,
                targetId, pending.splashRadiusFt, gatedDamage, pending.save.ability, pending.save.halfOnSave, dc,
                pending.casterLevel, pending.slotLevel, new Set([targetId]),
              );
            }

            // Green-Flame Blade-style splash: one nearest enemy within reach of the hit target
            // takes flat, no-save damage — no attack roll or save involved, unlike the
            // Hail-of-Thorns splash above, so it's resolved directly rather than through
            // resolveSplashAoE (which always rolls a save per creature it hits).
            if (pending.splashOnHit?.length && pending.splashRadiusFt) {
              const splashTargetId = pickChainTarget(cid, targetId, new Set([targetId]), pending.splashRadiusFt);
              const splashParticipant = splashTargetId ? encounter.findParticipant(splashTargetId) : undefined;
              if (splashParticipant && !splashParticipant.isDead()) {
                const splashType: CreatureType = splashParticipant.isPlayer ? 'Humanoid' : (splashParticipant.creature?.creatureType ?? 'Humanoid');
                const splashRolled = rollApplicableDamage(
                  pending.splashOnHit, splashType, pending.casterLevel, pending.slotLevel, undefined, pending.casterAbilityMod,
                );
                if (splashRolled) {
                  const splashCtx = await engine.trigger('beforeDamage', {
                    sourceId: attackerId, targetId: splashParticipant.id, targetName: splashParticipant.name,
                    amount: splashRolled.total, damageType: splashRolled.damageType, sourceName: pending.spellName,
                  });
                  const splashDamage = Math.max(0, splashCtx.amount);
                  if (splashParticipant.isPlayer) await applyDamageToPlayer(cid, splashParticipant, splashDamage, { sourceId: attackerId, damageType: splashRolled.damageType });
                  else await applyDamageToCreature(cid, splashParticipant.id, splashDamage, { damageType: splashRolled.damageType });
                  await engine.trigger('afterDamage', splashCtx);
                  const splashMsg = {
                    text: `${pending.spellName}'s flame leaps to ${splashParticipant.name} for ${splashDamage} ${splashRolled.damageType ?? ''} damage.`,
                    senderName: 'System', timestamp: Date.now(),
                  };
                  void postChat(cid, splashMsg, [attackerId]);
                }
              }
            }

            // Secondary save-gated effects (Thunderous Smite's push+Prone, Searing Smite's
            // Burning) — same save roll as above, not re-rolled.
            if (pending.save) {
              if (!saved) {
                const gated = pending.effects.filter(e => e.type !== 'damage' && e.gatedBySave);
                for (const e of gated) {
                  if (e.type === 'condition' && e.condition) {
                    await applyCondition(cid, targetId, e.condition);
                    // No-op unless the smite is a concentration spell the attacker is holding (Banishing Smite).
                    await linkConcentrationCondition(cid, attackerId, pending.spellName, targetId, e.condition);
                  }
                  if ((e.type === 'push' || e.type === 'pull') && e.distance) {
                    const positions2 = positionsOf(cid, attackerName);
                    const casterPos = positions2[attackerName] ?? positions2[attackerId];
                    const targetPos2 = positions2[targetId];
                    if (casterPos && targetPos2) {
                      const dungeon = dungeonOf(cid, attackerName);
                      const occupied = takenCells(fightOf(cid, targetId), positions2, targetId);
                      const moved = resolveForcedMovement(
                        dungeon?.cells, occupied, targetPos2.gx, targetPos2.gy, casterPos.gx, casterPos.gy,
                        e.distance, e.type === 'pull' ? 'pull' : 'push',
                        dungeon ? closedDoorCells(dungeon, { forMovement: true }) : undefined, cellsOfId(cid, targetId),
                      );
                      if (moved.gx !== targetPos2.gx || moved.gy !== targetPos2.gy) {
                        positions2[targetId] = moved;
                        toDungeonOf(cid, targetId).emit('token:moved', { tokenId: targetId, gx: moved.gx, gy: moved.gy });
                      }
                    }
                  }
                }

                const gatedHooks = pending.hooks?.filter(h => h.gatedBySave);
                if (gatedHooks?.length) {
                  await registerSpellHooks(engine, gatedHooks, pending.spellName, {
                    ownerId: targetId, casterId: attackerId,
                    casterLevel: pending.casterLevel, slotLevel: pending.slotLevel,
                    currentRound: encounter.currentRound?.number ?? 1, dc,
                  });
                  // What the spell put on the target goes with the caster's concentration.
                  await linkConcentrationTarget(cid, attackerId, pending.spellName, targetId);
                }
              } else if (pending.endsOnSave) {
                // "On a successful save, the vines shrivel away, and the spell ends."
                await breakConcentration(cid, attackerId);
              }
            }

            // Hooks with no save gate at all (Searing Smite's Burning — the hit always starts
            // it; only its own per-turn saveToEnd, not this attack, ever ends it) register
            // regardless of pending.save above.
            const ungatedHooks = pending.hooks?.filter(h => !h.gatedBySave);
            if (ungatedHooks?.length) {
              const casterAbility = spellcastingAbilityFor(char, pending.spellName);
              const dc = 8 + charProf + statMod(char.stats[casterAbility]) + dcBonusFor(engine, attackerId);
              await registerSpellHooks(engine, ungatedHooks, pending.spellName, {
                ownerId: targetId, casterId: attackerId,
                casterLevel: pending.casterLevel, slotLevel: pending.slotLevel,
                currentRound: encounter.currentRound?.number ?? 1, dc,
              });
              await linkConcentrationTarget(cid, attackerId, pending.spellName, targetId);
            }
          }
        }

        // Sneak Attack's gate: Advantage, or a non-Incapacitated ally within 5ft of the target.
        const helpfulAllyNearTarget = !!targetPos && await hasHelpfulAllyWithinMeleeRange(cid, attackerId, targetPos.gx, targetPos.gy);
        const dmgCtx = await engine.trigger('beforeDamage', {
          sourceId: attackerId, targetId, targetName: creature.name,
          amount: damage, damageType: weaponOverride?.damageType ?? bonusWeaponDamageType ?? weaponDamageType(char, weapon), sourceName: weapon.name,
          isMelee, weaponTwoHanded: weapon.twoHanded, hasOffhandWeapon,
          attackRollMode: breakdown.mode,
          isFinesseOrRangedWeapon: weapon.isFinesse || !isMelee,
          allyAdjacentToTargetNotIncapacitated: helpfulAllyNearTarget,
        });
        damage = Math.max(0, dmgCtx.amount);
        resistances = dmgCtx.resistances;
        // Hunter's Mark, Divine Favor, ... — OnHitBonusDamageHook already folded these into
        // `damage` above; itemized here too so the combat log shows them as their own line
        // instead of the total silently growing past weapon-die + stat-bonus with no explanation.
        if (dmgCtx.bonusSources?.length) {
          const hookTotal = dmgCtx.bonusSources.reduce((sum, s) => sum + s.amount, 0);
          const hookNames = dmgCtx.bonusSources.map(s => s.sourceName).join(' + ');
          bonus = bonus
            ? { spellName: `${bonus.spellName} + ${hookNames}`, damageType: bonus.damageType, total: bonus.total + hookTotal }
            : { spellName: hookNames, damageType: dmgCtx.bonusSources[0]?.damageType, total: hookTotal };
        }
        const headshot = await applyDamageToCreature(cid, targetId, damage, { sourceId: attackerId, isCrit, damageType: dmgCtx.damageType, part: struck?.name });
        if (headshot) {
          damage += headshot;
          bonus = bonus
            ? { spellName: `${bonus.spellName} + Headshot`, damageType: bonus.damageType, total: bonus.total + headshot }
            : { spellName: 'Headshot', damageType: dmgCtx.damageType, total: headshot };
        }
        await engine.trigger('afterDamage', dmgCtx);

        // Tavern Brawler: once per turn, push the target 5 feet on an Unarmed Strike hit.
        if (weapon.id === 'unarmed-strike' && hasOriginFeat(char, 'Tavern Brawler') && !attackerParticipant?.tavernBrawlerPushUsed) {
          pushAway(cid, attackerName, targetId, 5);
          if (attackerParticipant) attackerParticipant.tavernBrawlerPushUsed = true;
        }
        // Grappler's Punch and Grab: an Unarmed Strike hit with the Attack action can also Grapple.
        if (weapon.id === 'unarmed-strike' && actionType !== 'bonusAction') await tryPunchAndGrab(cid, char, attackerParticipant, targetId);
        if (mastery) cleaveTo = await masteryOnHit(cid, { char, attackerId, attackerName, targetId, creature, weapon, mastery, statBonus, charProf, damage, isMelee, cleave, autoCleave });
      } else if (mastery === 'Graze' && statBonus > 0) {
        await graze(cid, char, attackerId, targetId, creature.name, weapon, statBonus);
      }

      engine.spendAttackBound(attackerId);
      const atkResult = {
        ...(cover !== 'none' ? { cover } : {}),
        attackerName,
        targetName: creature.name,
        targetId,
        ...(struck ? { targetPart: struck.name } : {}),
        ...(struck?.broken && !wasBroken ? { partBroken: struck.name } : {}),
        weaponName: weapon.name,
        isMelee,
        d20: roll,
        breakdown,
        attackBonus: atkCtx.attackBonus,
        statName,
        total,
        ac: atkCtx.ac,
        hit,
        isCrit,
        damage,
        damageRoll,
        damageType: weaponOverride?.damageType ?? bonusWeaponDamageType ?? weaponDamageType(char, weapon),
        damageFormula: weapon.damage,
        damageStatBonus,
        bonusSpellName: bonus?.spellName,
        bonusDamage: bonus?.total,
        bonusDamageType: bonus?.damageType,
        critRolls,
        resistances,
        remainingHp: hit ? encounter.findCreature(targetId)?.currentHp : undefined,
        targetDead: encounter.findCreature(targetId)?.isDead() ?? false,
      };
      toFight(encounter).emit('combat:attack:result', atkResult);

      void (async () => {
        try {
          const config = await getConfig();
          if (!hasFeatureProvider(config, 'combatNarration') || finaleTells(encounter, atkResult)) return;
          const flavour = await generateCombatFlavour(atkResult, getFeatureProvider(config, 'combatNarration'));
          if (!flavour) return;
          const msg = { text: flavour, senderName: 'Combat', timestamp: Date.now() }; // per-hit flavour stays unvoiced — only the aftermath is narrated
          await postChat(cid, msg, [attackerId]);
        } catch (err) { logError('index:combatFlavour', err); }
      })();
      if (cleaveTo && !encounter.ended) await resolvePlayerAttack(cid, { attackerId, attackerName, targetId: cleaveTo, weapon, actionType: 'action' }, { cleave: true });
      return { hit };
}

/** What a cast of a non-attack spell carries — the `combat:spell:cast` socket payload, also what an AI-controlled party member's turn sends. */
export interface SpellCastPayload {
  casterId: string; casterName: string; spell: Spell; slotLevel: number; targetIds: string[];
  chosenDamageType?: string; chosenCommand?: string; chosenSkill?: string; chosenAbility?: AbilityKey; chosenMode?: string; chosenFamiliar?: StoredFamiliar;
  originGx?: number; originGy?: number; aimGx?: number; aimGy?: number;
  /** Cast as a Ritual (chat: /ritual): out of a fight only, no slot, 10 extra minutes. */
  ritual?: boolean;
}

/**
 * The client names a player's token by name (Canvas keys positions that way), so a click on an ally or on yourself
 * arrives as "Viper", not the character id. Hooks, conditions and the sheet all key on the id: a hook registered
 * under the name never matched an attack on its owner (Mage Armor did nothing). Every id is rewritten to the real one here.
 */
async function canonicalTargetIds(cid: string, casterId: string, ids: string[]): Promise<string[]> {
  const encounter = fightOf(cid, casterId);
  const chars = ids.some(id => !encounter?.findParticipant(id)) ? await listCharacters(cid) : [];
  return ids.map(id => encounter?.findParticipant(id)?.id ?? chars.find(c => c.id === id || c.name === id)?.id ?? id);
}

export async function resolvePlayerSpellAttack(
  campaignId: string,
  { casterId, casterName, targetIds, spell, slotLevel, chosenDamageType, targetPart }: {
    casterId: string; casterName: string; targetIds: string[]; spell: Spell; slotLevel: number; chosenDamageType?: string;
    /** A targeted attack's body part on targetIds[0] — every beam at that creature aims at it (see resolvePlayerAttack). */
    targetPart?: string | undefined;
  },
): Promise<{ hit: boolean } | undefined> {
      const cid = campaignId;
      const encounter = fightOf(cid, casterId);
      if (!encounter || !targetIds.length) return;
      targetIds = await canonicalTargetIds(cid, casterId, targetIds);
      const aimedAt = targetIds[0];
      if (spell.combat?.reactionTrigger) return; // reaction spells are cast from the reaction offer only

      const char = await getCharacter(cid, casterId);
      if (!char) return;
      if (targetIds.every(id => encounter.findCreature(id)?.isDead())) return;

      // Redirecting an already-sustained spell (Witch Bolt) is free — no slot, and costs a Bonus
      // Action per RAW rather than the spell's normal casting-time cost (which paid for the
      // original cast already). Reaction-cast spells are never initiated from here — they are
      // offered mid-resolution by ReactionOfferHook, which spends the reaction itself.
      // A sustained beam (Witch Bolt) is only "free" against the target it is already locked on; any other
      // target is a new casting (a slot, and the old arc ends).
      const beam = spell.combat?.sustainedBeam;
      const link = await concentrationLinkOf(cid, casterId, spell.name);
      const free = !!link && (!beam || targetIds[0] === link.targetIds[0]);
      if (beam && free) {
        const refuse = (reason: string) => { const sid = playerSocketIds.get(casterId); if (sid) io.to(sid).emit('combat:attack:blocked', { reason }); };
        const positions = positionsOf(cid, casterName);
        const from = positions[casterName] ?? positions[casterId];
        const to = positions[targetIds[0]!];
        const distFt = from && to ? Math.max(Math.abs(to.gx - from.gx), Math.abs(to.gy - from.gy)) * 5 : 0;
        if ((encounter.currentRound?.number ?? 1) <= (link.startedRound ?? 0)) { refuse(`${spell.name}'s arc can only be used on a later turn`); return; }
        if (distFt > spellRangeFeet(spell, char.level) || coverFrom(cid, casterName, targetIds[0]!) === 'total') {
          await breakConcentration(cid, casterId);
          refuse(`${spell.name} ends — the target is out of range or behind total cover`);
          return;
        }
      }
      const rangeReason = free ? undefined : sightBlocker(encounter, cid, casterId, spell, targetIds) ?? spellRangeBlocker(encounter, cid, casterId, spell, char.level ?? 1, targetIds);
      if (rangeReason) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: rangeReason });
        return;
      }
      const castCost = free ? 'bonusAction' : (spell.combat?.actionCostOverride ?? actionCostFromCastingTime(spell.castingTime));
      if (castCost && castCost !== 'reaction' && !trySpendAction(cid, casterId, castCost)) return;

      const castRefusal = free ? null : await trySpendSpellCast(cid, casterId, char, slotLevel, spell.name);
      if (castRefusal) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: castRefusal });
        return;
      }

      // ponytail: Chaos Bolt/Chromatic Orb's leap is hardcoded by spell name rather than a
      // generic chain-effect schema field — generalize if a third chaining spell shows up.
      const chainable = spell.name === 'Chaos Bolt' || spell.name === 'Chromatic Orb';
      // A chaining spell draws each bolt as it resolves instead (its type can come off the damage roll).
      if (!chainable) emitSpellVfx(cid, { casterId, casterName, spell, targetIds, chosenDamageType });

      // Casting and attacking end a Sanctuary on you; an attack roll also ends Friends.
      await breakSanctuaryOn(cid, casterId);
      await endHostilityCharms(cid, casterId);
      await endTethersOnCasterTargets(cid, casterId, targetIds);

      const spellAbility = spellcastingAbilityFor(char, spell.name);
      const abilityMod = statMod(char.stats[spellAbility]);
      const charProf = char.proficiencyBonus ?? 2;
      // Bless/Bane — rerolled fresh against every attack, not fixed at cast time (see RollModifierHook).
      // Caster-side, so the same for every target in a chain (Chaos Bolt/Chromatic Orb); Blade
      // Ward is target-side instead and gets added per-target below, inside the loop.
      const baseToHitLines: RollModifier[] = [
        { label: STAT_FULL[spellAbility.toUpperCase()] ?? spellAbility, value: abilityMod },
        { label: 'Proficiency', value: charProf },
        ...attackRollMods(getStateEngine(cid), casterId),
        ...exhaustionLine(char),
      ];
      const dc = 8 + charProf + abilityMod + dcBonusFor(getStateEngine(cid), casterId);

      const engine = getStateEngine(cid);
      await engine.trigger('beforeSpellCast', {
        casterId, casterName, spellName: spell.name,
        spellLevel: spell.level, slotLevel, targetIds,
      });

      const chainCap = spell.name === 'Chromatic Orb' ? Math.max(1, slotLevel) : 8; // Chromatic Orb: at most as many leaps as the slot's level (2024); Chaos Bolt has no RAW cap, safety-capped
      const chainVisited = new Set(targetIds);
      const leapFrom = new Map<string, string>();
      const primaryEffect = spell.combat?.onHit?.find(e => e.type === 'damage');

      // One roll per bolt/blast the slot buys (Spellfire Flare); a client can't ask for more than that.
      const queue = targetIds.slice(0, spellTargetCount(spell, slotLevel, char.level ?? 1).max);
      const hitTargetIds: string[] = [];
      let chainJumps = 0;
      let attackIndex = 0;
      let first = true;
      while (queue.length) {
        const targetId = queue.shift()!;
        if (!first) await sleep(500);
        first = false;
        if (encounter.ended) return;

        // "A creature or an object" (Fire Bolt, Eldritch Blast, ...): a prop on the map is a legal target.
        if (spell.combat?.targetsObjects && !encounter.findCreature(targetId)) {
          const attacked = await resolveSpellAttackOnObject({
            cid, casterId, casterName, char, spell, targetId,
            toHitLines: [...baseToHitLines], slotLevel, chosenDamageType, abilityMod,
          });
          if (attacked) attackIndex++;
          continue;
        }
        const creature = encounter.findCreature(targetId);
        if (!creature || creature.isDead()) continue;
        // Cover (2024 PHB): Half +2 / Three-Quarters +5 AC; Total can't be targeted directly.
        const rawCover = coverFrom(cid, casterName, targetId);
        if (rawCover === 'total') {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${creature.name} has total cover` });
          continue;
        }
        const cover = spell.combat?.ignoresCover ? 'none' : rawCover; // Spellfire Flare: no benefit from Half or Three-Quarters Cover
        const part = targetId === aimedAt ? findPart(creature.parts, targetPart) : undefined;
        const creatureAc = creature.ac + COVER_BONUS[cover] + (part?.acMod ?? 0);
        attackIndex++;
        const toHitLines = [...baseToHitLines, ...bladeWardPenalty(cid, targetId)];
        const attackBonus = sumModifiers(toHitLines);

        // Redirecting an already-sustained spell (Witch Bolt) auto-hits, no roll — only the
        // initial slotted cast is a real attack roll that can miss.
        let roll = 0;
        let breakdown: RollBreakdown | undefined;
        let atkCtx: AttackContext;
        let total: number;
        let hit: boolean;
        if (free) {
          atkCtx = {
            attackerId: casterId, attackerName: casterName,
            targetId, targetName: creature.name, targetIsPlayer: false,
            sourceName: spell.name, d20: 0, attackBonus, ac: creatureAc,
            total: attackBonus, hit: true,
          };
          total = attackBonus;
          hit = true;
        } else {
          const positions = positionsOf(cid, casterName);
          const casterPos = positions[casterName] ?? positions[casterId];
          const targetPos = positions[targetId];
          breakdown = withModifiers(rollD20(spellModeSources(cid, char, casterId, casterName, targetId, creature, casterPos, targetPos), char), toHitLines);
          roll = keptDie(breakdown);
          await revealHidden(cid, casterId); // as for a weapon swing: Advantage on this roll, then the Hide ends
          atkCtx = await engine.trigger('afterAttackRoll', await engine.trigger('beforeAttackRoll', {
            attackerId: casterId, attackerName: casterName,
            targetId, targetName: creature.name,
            targetIsPlayer: false,
            attackKind: 'spell', sourceName: spell.name,
            d20: roll,
            attackBonus,
            ac: creatureAc,
            total: roll + attackBonus,
            hit: resolveHit(roll, attackBonus, creatureAc),
          }));
          if (encounter.ended) return;

          total = atkCtx.total = atkCtx.d20 + atkCtx.attackBonus;
          hit = atkCtx.hit = resolveHit(atkCtx.d20, atkCtx.attackBonus, atkCtx.ac);
          breakdown = reconcile(breakdown, atkCtx.d20, atkCtx.attackBonus);
        }

        const isCrit = atkCtx.d20 === 20;
        const struck = hit ? partStruck(creature.parts, part) : part; // as resolvePlayerAttack: an untargeted hit lands on a random part
        const wasBroken = struck?.broken ?? false;
        const rollSpellDamage = () => beam && free
        ? { total: rollDice(beam.damage), formula: beam.damage, damageType: beam.damageType }
        : chainable && primaryEffect
          ? rollChainableDamage(primaryEffect, char.level ?? 1, slotLevel, { deriveTypeFromRoll: spell.name === 'Chaos Bolt', chosenDamageType })
          : rollApplicableDamage(spell.combat?.onHit, creature.creatureType, char.level ?? 1, slotLevel, chosenDamageType, abilityMod);
        let rolledDamage = rollSpellDamage();
        if (chainable) emitSpellVfx(cid, { casterId, casterName, spell, targetIds: [targetId], chosenDamageType: rolledDamage?.damageType ?? chosenDamageType, fromId: leapFrom.get(targetId) });
        let critRolls: number[] | undefined;
        if (isCrit && rolledDamage) {
          // Crit: a second pass of the spell's damage dice (maxed under Perkins Crit), summed — 5e
          // doubles dice, not the flat total. The formula stays the one pass; the log doubles it.
          const second = (await getHouseRules(cid)).perkinsCrit ? maxDiceValue(rolledDamage.formula) : rollSpellDamage()?.total;
          if (second !== undefined) {
            critRolls = [rolledDamage.total, second];
            rolledDamage = { ...rolledDamage, total: rolledDamage.total + second };
          }
        }

        let damage: number | undefined;
        let damageRoll: number | undefined;
        let resistances: DamageContext['resistances'];
        let bonus: { spellName: string; damageType: string | undefined; total: number } | undefined;
        if (hit && rolledDamage) {
          damageRoll = rolledDamage.total;
          const dmgCtx = await engine.trigger('beforeDamage', {
            sourceId: casterId, targetId, targetName: creature.name,
            amount: damageRoll, // no spellcasting-mod bonus on spell damage, per 5e rules
            damageType: rolledDamage.damageType, sourceName: spell.name,
          });
          damage = Math.max(0, dmgCtx.amount);
          resistances = dmgCtx.resistances;
          // Hex, Hunter's Mark redirected onto a spell-attack cast, ... — OnHitBonusDamageHook
          // already folded these into `damage` above; itemized here too so the combat log shows
          // them as their own line instead of the total silently growing with no explanation,
          // same treatment combat:attack's weapon-hit path already gets.
          if (dmgCtx.bonusSources?.length) {
            const hookTotal = dmgCtx.bonusSources.reduce((sum, s) => sum + s.amount, 0);
            const hookNames = dmgCtx.bonusSources.map(s => s.sourceName).join(' + ');
            bonus = { spellName: hookNames, damageType: dmgCtx.bonusSources[0]?.damageType, total: hookTotal };
          }
          const headshot = await applyDamageToCreature(cid, targetId, damage, { sourceId: casterId, isCrit, damageType: rolledDamage.damageType, part: struck?.name });
          if (headshot) {
            damage += headshot;
            bonus = bonus
              ? { spellName: `${bonus.spellName} + Headshot`, damageType: bonus.damageType, total: bonus.total + headshot }
              : { spellName: 'Headshot', damageType: rolledDamage.damageType, total: headshot };
          }
          await engine.trigger('afterDamage', dmgCtx);

          if (chainable && chainJumps < chainCap && 'matchedDie' in rolledDamage && rolledDamage.matchedDie) {
            const next = pickChainTarget(cid, targetId, chainVisited);
            if (next) { chainVisited.add(next); leapFrom.set(next, targetId); chainJumps++; queue.push(next); }
          }
        }

        if (hit) {
          hitTargetIds.push(targetId);
          await registerSpellHooks(engine, spell.combat?.hooks ?? [], spell.name, {
            ownerId: targetId, casterId, casterLevel: char.level ?? 1, slotLevel,
            currentRound: encounter.currentRound?.number ?? 1,
          });

          // Thorn Whip's pull — same forced-movement pathway Tavern Brawler's shove uses above,
          // generalized to any onHit push/pull effect on an attack-resolution spell.
          const forcedMove = (spell.combat?.onHit ?? []).find(e => (e.type === 'push' || e.type === 'pull') && effectApplies(e, creature.creatureType ?? 'Humanoid', creature.size ?? 'Medium'));
          if (forcedMove?.distance) {
            const positions2 = positionsOf(cid, casterName);
            const casterPos2 = positions2[casterName] ?? positions2[casterId];
            const targetPos2 = positions2[targetId];
            if (casterPos2 && targetPos2) {
              const dungeon2 = dungeonOf(cid, casterName);
              const occupied2 = takenCells(fightOf(cid, targetId), positions2, targetId);
              const moved2 = resolveForcedMovement(
                dungeon2?.cells, occupied2, targetPos2.gx, targetPos2.gy, casterPos2.gx, casterPos2.gy,
                forcedMove.distance, forcedMove.type === 'pull' ? 'pull' : 'push',
                dungeon2 ? closedDoorCells(dungeon2, { forMovement: true }) : undefined, cellsOfId(cid, targetId),
              );
              if (moved2.gx !== targetPos2.gx || moved2.gy !== targetPos2.gy) {
                positions2[targetId] = moved2;
                toDungeonOf(cid, targetId).emit('token:moved', { tokenId: targetId, gx: moved2.gx, gy: moved2.gy });
              }
            }
          }
        }

        // Ice Knife's shape: "hit or miss, the shard explodes" — a save-based AoE burst runs
        // unconditionally alongside the attack roll above, not gated by whether it hit.
        if (spell.combat?.onSave?.length && spell.combat.save) {
          await resolveSplashAoE(
            cid, casterId, casterName, spell.name,
            targetId, spell.combat.splashRadiusFt ?? 0, spell.combat.onSave,
            spell.combat.save.ability, spell.combat.save.halfOnSave, dc,
            char.level ?? 1, slotLevel,
          );
        }

        const atkResult: SpellAttackResult = {
          ...(cover !== 'none' ? { cover } : {}),
          attackerName: casterName,
          targetName: creature.name,
          targetId,
          ...(struck ? { targetPart: struck.name } : {}),
          ...(struck?.broken && !wasBroken ? { partBroken: struck.name } : {}),
          spellName: spell.name,
          d20: roll,
          breakdown,
          attackBonus,
          statName: 'Spellcasting',
          total,
          ac: atkCtx.ac,
          hit,
          isCrit,
          damage,
          damageRoll,
          damageType: rolledDamage?.damageType,
          damageFormula: rolledDamage?.formula,
          bonusSpellName: bonus?.spellName,
          bonusDamage: bonus?.total,
          bonusDamageType: bonus?.damageType,
          critRolls,
          resistances,
          remainingHp: hit ? encounter.findCreature(targetId)?.currentHp : undefined,
          targetDead: encounter.findCreature(targetId)?.isDead() ?? false,
        };
        toFight(encounter).emit('combat:spell:attack:result', atkResult);

        if (hit) {
          const visual = impactVisualFor(spell.combat, rolledDamage?.damageType);
          toFight(encounter).emit('combat:effect:impact', { targetId, targetName: creature.name, color: visual.color, style: visual.style });
        }

        // Only narrate the first attack roll of a multi-roll cast — a wall of AI flavour text
        // for every dart/blast/leap isn't worth the extra provider calls.
        if (attackIndex === 1) {
          void (async () => {
            try {
              const config = await getConfig();
              if (!hasFeatureProvider(config, 'combatNarration') || finaleTells(encounter, atkResult)) return;
              const flavour = await generateCombatFlavour(atkResult, getFeatureProvider(config, 'combatNarration'));
              if (!flavour) return;
              const msg = { text: flavour, senderName: 'Combat', timestamp: Date.now() }; // per-hit flavour stays unvoiced — only the aftermath is narrated
              await postChat(cid, msg, [casterId]);
            } catch (err) { logError('index:combatFlavour', err); }
          })();
        }
      }

      // The sustained arc keeps its original start; only a fresh casting (re)starts concentration. It is locked
      // on its target hit or miss.
      if (requiresConcentration(spell) && !(beam && free)) {
        await startConcentrating(cid, casterId, spell.name, beam ? targetIds : hitTargetIds, [], encounter.currentRound?.number);
      }
      await engine.trigger('afterSpellCast', {
        casterId, casterName, spellName: spell.name,
        spellLevel: spell.level, slotLevel, targetIds,
      });
      return { hit: hitTargetIds.length > 0 };
}

  // Save-based spell (single-target or AoE) — computes the DC once, then rolls each
  // affected target's save mechanically and applies damage/conditions behind the curtain.
export async function resolvePlayerSpellCast(
  campaignId: string,
  { casterId, casterName, spell, slotLevel, targetIds, chosenDamageType, chosenCommand, chosenSkill, chosenAbility, chosenMode, chosenFamiliar, originGx, originGy, aimGx, aimGy, ritual }: SpellCastPayload,
): Promise<void> {
      const cid = campaignId;
      // A caster at 0 HP casts nothing until someone heals them (creature casters have no character: never blocked here).
      if (((await getCharacter(cid, casterId))?.currentHp ?? 1) <= 0) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${casterName} is unconscious` });
        return;
      }
      const familiar = sanitizeFamiliar(chosenFamiliar);
      targetIds = await canonicalTargetIds(cid, casterId, targetIds);

      // A Ritual is out of a fight only: in one the same spell is cast normally, with a slot. It also needs an effect that works out here.
      if (ritual) {
        const reason = fightOf(cid, casterId) ? `${spell.name} can't be cast as a ritual in a fight — cast it normally, with a spell slot`
          : !spell.combat?.explorationCastable && !spell.combat?.journalOnly ? `${spell.name} has nothing to do as a ritual outside a fight` : undefined;
        if (reason) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason });
          return;
        }
      }

      // A spell with a reaction trigger (Shield, Hellish Rebuke, Absorb Elements) is cast when that trigger happens,
      // through the reaction offer, which spends the Reaction. Cast by hand it would cost nothing and fire for no reason.
      if (spell.combat?.reactionTrigger) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${spell.name} is cast as a reaction, when its trigger happens` });
        return;
      }

      // Journal-only spells (Ceremony) never resolve mechanically and can't be cast while combat
      // is active — no action, no attack/save, just a slot spend and a journal/chat line.
      if (spell.combat?.journalOnly) {
        if (fightOf(cid, casterId)) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${spell.name} can't be cast in combat` });
          return;
        }
        const char = await getCharacter(cid, casterId);
        if (!char) return;
        const castRefusal = ritual ? await tryRitualCast(cid, casterId, char, spell) : await trySpendSpellCast(cid, casterId, char, slotLevel, spell.name);
        if (castRefusal) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: castRefusal });
          return;
        }
        const msg = { text: `${casterName} performs the rite of ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
        void postChat(cid, msg, [casterId]);
        return;
      }

      // Exploration-castable spells (combat.explorationCastable) skip the whole action-economy/
      // encounter gate outside combat: same spell slot spend, no action, no turn. Cast during an
      // active fight, they fall through to the normal gated path below instead. Two shapes: traps
      // (Snare, Alarm) place on the battlefield; everything else (Detect Magic, Comprehend
      // Languages, ...) has no mechanical resolution of its own — just spend the slot and
      // announce so the GM can narrate what it senses/does.
      if (spell.combat?.explorationCastable && !fightOf(cid, casterId)) {
        const char = await getCharacter(cid, casterId);
        if (!char) return;
        const castRefusal = ritual ? await tryRitualCast(cid, casterId, char, spell) : await trySpendSpellCast(cid, casterId, char, slotLevel, spell.name);
        if (castRefusal) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: castRefusal });
          return;
        }
        if (spell.combat.placesTrap) {
          await placeTrapSpell(cid, char, casterName, spell, originGx, originGy);
          return;
        }
        // A Concentration spell cast out here ends the one before it, same as in a fight, and is held until the timer or a break.
        if (requiresConcentration(spell)) await breakConcentration(cid, casterId);
        await revealToCaster(cid, casterId, casterName, spell, targetIds);
        let heldOn = [casterId];
        // Temporary Hit Points laid on yourself out of a fight (False Life): they are on the sheet when the fight starts.
        const tempHpEffect = spell.combat.onHit?.find(e => e.type === 'tempHp');
        const tempHpDice = tempHpEffect && (resolveSpellDamageDice(tempHpEffect.scaling, char.level ?? 1, slotLevel) ?? tempHpEffect.scaling?.base);
        if (tempHpDice) {
          const updated = await updateCharacter(cid, casterId, c => ({ ...c, tempHp: setTempHp(c.tempHp, rollDice(tempHpDice)) }));
          io.to(campaignRoom(cid)).emit('combat:player:tempHp', { characterId: casterId, characterName: casterName, tempHp: updated?.tempHp ?? 0 });
        }
        if (spell.combat.grantsItem) await grantItem(cid, casterId, spell.combat.grantsItem, spell);
        if (spell.combat.grantsWeapon) await grantWeapon(cid, casterId, spell.combat.grantsWeapon, spell.name);
        if (spell.combat.grantsCompanion) {
          await grantCompanion(cid, casterId, casterName, companionFor(char, spell, familiar, await expiryOf(cid, spell)));
          await rememberFamiliar(cid, casterId, familiar);
        }
        if (spell.combat.followingObject) await placeFollowingObject(cid, casterId, casterName, spell.combat.followingObject, spell);
        if (spell.combat.hooks?.length) {
          // A Self spell (Disguise Self) buffs the caster; one with a range (Longstrider's touch) buffs the creatures
          // picked, as many as the slot buys.
          const abilityMod = statMod(char.stats[spellcastingAbilityFor(char, spell.name)]);
          const owners = spellRangeFeet(spell) > 0 && targetIds.length ? targetIds.slice(0, spellTargetCount(spell, slotLevel, char.level ?? 1).max) : [casterId];
          heldOn = owners;
          for (const ownerId of owners) {
            await registerSpellHooks(getStateEngine(cid), spell.combat.hooks, spell.name, {
              ownerId, casterId, casterLevel: char.level ?? 1, slotLevel,
              currentRound: 1,
              dc: 8 + (char.proficiencyBonus ?? 2) + abilityMod + dcBonusFor(getStateEngine(cid), casterId),
              currentWorldTimeSecs: await getWorldTimeSecs(cid),
            });
          }
        }
        const msg = { text: `${casterName} casts ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
        void postChat(cid, msg, [casterId]);
        if (requiresConcentration(spell)) await startConcentrating(cid, casterId, spell.name, heldOn, [], undefined, concentrationSecsAt(spell, slotLevel));
        return;
      }

      // Combat casting — resolved within the caster's own fight.
      const encounter = fightOf(cid, casterId);
      if (!encounter) return;

      const char = await getCharacter(cid, casterId);
      if (!char) return;

      // Out of the spell's range: refused before anything is spent, whichever spell it is.
      const rangeReason = sightBlocker(encounter, cid, casterId, spell, targetIds) ?? spellRangeBlocker(encounter, cid, casterId, spell, char.level ?? 1, targetIds, originGx !== undefined && originGy !== undefined ? { gx: originGx, gy: originGy } : undefined);
      if (rangeReason) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: rangeReason });
        return;
      }

      // Revivify — the one cast that targets the dead, so it can't go through the target loop
      // below (which skips them). Checked before the action and slot are spent.
      if (spell.combat?.revivesTarget) {
        const target = encounter.findParticipant(targetIds[0] ?? '');
        const blocker = target?.isPlayer ? await revivifyBlocker(cid, casterId, target.id) : 'Revivify only works on a fallen party member.';
        const sid = playerSocketIds.get(casterId);
        if (blocker) { if (sid) io.to(sid).emit('combat:attack:blocked', { reason: blocker }); return; }
        if (!trySpendAction(cid, casterId, 'action')) return;
        const castRefusal = await trySpendSpellCast(cid, casterId, char, slotLevel, spell.name);
        if (castRefusal) {
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: castRefusal });
          return;
        }
        await reviveCharacter(cid, casterId, target!.id);
        return;
      }

      // Shillelagh: you must be holding a Club or Quarterstaff. Refused before anything is spent.
      const heldReason = heldWeaponBlocker(char, spell);
      if (heldReason) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: heldReason });
        return;
      }

      // Spare the Dying: "a creature that has 0 Hit Points and isn't dead". Refused before anything is spent.
      if (spell.combat?.stabilizesTarget) {
        const reason = stabilizeBlocker(encounter.findParticipant(targetIds[0] ?? ''));
        if (reason) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason });
          return;
        }
      }

      // "Target a Beast" / "One Humanoid": a creature of another type isn't a legal target. Refused before anything is spent.
      const typeReason = targetTypeBlocker(spell, targetIds.flatMap(id => {
        const p = encounter.findParticipant(id);
        return p ? [{ name: p.name, type: (p.isPlayer ? 'Humanoid' : (p.creature?.creatureType ?? 'Humanoid')) as CreatureType, int: p.creature?.stats.int }] : [];
      }));
      if (typeReason) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: typeReason });
        return;
      }

      // "The creatures must be within 30 feet of each other" (Cause Fear's extra targets). Refused before anything is spent.
      const clusterReason = targetClusterBlocker(spell, targetIds.flatMap(id => {
        const p = encounter.findParticipant(id);
        const at = p ? positionsOf(cid, casterName)[p.isPlayer ? p.name : p.id] : undefined;
        return p && at ? [{ name: p.name, ...at }] : [];
      }));
      if (clusterReason) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: clusterReason });
        return;
      }

      // A thrown object (Catapult): a loose prop, then the creature to throw it at. Refused before anything is spent.
      if (spell.combat?.launchesObject) {
        const reason = launchBlocker(cid, encounter, casterName, targetIds, spell, char.level ?? 1);
        if (reason) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason });
          return;
        }
      }

      // Command is one of its listed words (2024: "Choose the command from these options"); anything else is refused before a slot is spent.
      if (spell.combat?.commandOptions && chosenCommand !== undefined && !spell.combat.commandOptions.includes(chosenCommand)) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${spell.name}: choose ${spell.combat.commandOptions.join(', ')}` });
        return;
      }

      // A mark moves only once its target is down (Hex, Hunter's Mark: "if the target drops to 0 Hit Points before this spell ends, you can use a Bonus Action…").
      if (spell.combat?.autoHit && requiresConcentration(spell) && await isConcentratingOn(cid, casterId, spell.name)) {
        const marked = encounter.marks.get(casterId);
        const held = marked ? encounter.findParticipant(marked.targetId) : undefined;
        if (held && !held.isDown() && !held.isDead() && !targetIds.includes(held.id)) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${spell.name} stays on ${held.name} until it drops to 0 Hit Points` });
          return;
        }
      }

      // Dragonborn Breath Weapon (breathWeaponSpell): rebuilt from the saved ancestry so the
      // client's damage/area can't be spoofed — only the cone/line pick comes from the payload.
      // Spends RESOURCE_DEFS.breathWeapon instead of a slot, checked before the action is spent.
      const isBreath = spell.name === 'Breath Weapon';
      let breathUses: Record<string, number> | undefined;
      if (isBreath) {
        const rebuilt = breathWeaponSpell(char, spell.combat?.area?.shape === 'line' ? 'line' : 'cone');
        breathUses = rebuilt ? trySpendResource(char, 'breathWeapon') : undefined;
        if (!rebuilt || !breathUses) {
          const sid = playerSocketIds.get(casterId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: 'No uses of Breath Weapon left' });
          return;
        }
        spell = rebuilt;
      }
      // Armor of Shadows: the free Mage Armor is on yourself only.
      if (invocationSpell(char, spell.name)?.selfOnly) targetIds = [casterId];

      // Longer casting times (Find Familiar's 1 hour, Snare's 1 minute) cost a full action mid-fight,
      // same as the client's spellActionCost — Pact of the Chain's "cast it as a Magic action" too.
      const castCost = spell.combat?.actionCostOverride ?? actionCostFromCastingTime(spell.castingTime) ?? 'action';
      if (castCost !== 'reaction' && !trySpendAction(cid, casterId, castCost)) return;

      if (breathUses) {
        const nextResourceUses = breathUses;
        await updateCharacter(cid, casterId, fresh => ({ ...fresh, resourceUses: nextResourceUses }));
        io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: casterId, resourceUses: nextResourceUses });
      }

      // Redirecting an already-sustained spell (Hunter's Mark, Witch Bolt) is free — no slot, per
      // RAW — checked first so it wins over Favored Enemy below: retargeting a mark you're
      // already concentrating on costs neither a slot nor a Favored Enemy use.
      const alreadySustaining = await isConcentratingOn(cid, casterId, spell.name);

      // Ranger's Favored Enemy: Hunter's Mark twice per Long Rest with no slot spent, per 2024
      // PHB — the resource is spent here instead of the slot below, same shape as Redirecting an
      // already-sustained spell being free, just costing a different pool instead of nothing.
      let spentFavoredEnemy = false;
      if (!alreadySustaining && spell.name === "Hunter's Mark" && hasClassLevel(char, 'Ranger')) {
        const nextResourceUses = trySpendResource(char, 'favoredEnemy');
        if (nextResourceUses) {
          spentFavoredEnemy = true;
          await updateCharacter(cid, casterId, fresh => ({ ...fresh, resourceUses: nextResourceUses }));
          io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: casterId, resourceUses: nextResourceUses });
        }
      }

      const free = spentFavoredEnemy || alreadySustaining || isBreath;
      // A smite or strike waiting on your next hit is paid for by that hit: now it only has to be affordable.
      const paidOnHit = armsOnNextHit(spell) && targetIds.length === 1 && targetIds[0] === casterId;
      const castRefusal = free ? null : paidOnHit ? spellCastBlocker(char, slotLevel, spell.name) : await trySpendSpellCast(cid, casterId, char, slotLevel, spell.name);
      if (castRefusal) {
        const sid = playerSocketIds.get(casterId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: castRefusal });
        return;
      }

      emitSpellVfx(cid, { casterId, casterName, spell, targetIds, chosenDamageType, originGx, originGy, aimGx, aimGy });
      await breakSanctuaryOn(cid, casterId);
      await revealHidden(cid, casterId); // attacking or casting ends a Hide

      const combat = spell.combat;

      // Utility spells with a menu of effects (Mold Earth, Control Flames): the picked mode acts on the
      // cube at the cast point. Modes with no entry in modeEffects are narrative — the cast still costs what it costs.
      if (combat?.modeOptions?.length) {
        const mode = chosenMode ? combat.modeEffects?.[chosenMode] : undefined;
        const at = originGx !== undefined && originGy !== undefined ? { gx: Math.round(originGx), gy: Math.round(originGy) } : undefined;
        const sizeFt = (combat.area?.size ?? 5) + (combat.areaGrowthPerSlotFt ?? 0) * Math.max(0, slotLevel - spell.level);
        const modeArea = { ...(combat.area ?? { shape: 'cube' as const, origin: 'point' as const }), size: sizeFt };
        if (mode && at) {
          const modeOrigin = { gx: originGx!, gy: originGy! };
          if (mode.clearsDifficultTerrain) clearHazardCells(cid, modeOrigin, modeArea, encounter);
          if (mode.clearsObscurement) clearHazardCells(cid, modeOrigin, modeArea, encounter, 'obscurement');
          if (mode.difficultTerrain) placeHazardCells(cid, modeOrigin, modeArea, mode.difficultTerrain, encounter, { casterId, name: spell.name }, combat.hazardVisual);
          if (mode.extinguishes) await extinguishArea(cid, encounter, at, sizeFt);
        }
        void postChat(cid, { text: `${casterName} casts ${spell.name}${chosenMode ? ` (${chosenMode})` : ''}.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
        return;
      }

      // Places a hidden trap on the battlefield (Snare) instead of resolving against creatures —
      // Canvas's AoE-origin click sends the targeted cell rather than gathering targetIds for a
      // placesTrap spell. The trap sits inert until checkTrapAt (shared with dungeon-authored
      // traps) fires when something later steps on its cell.
      if (combat?.placesTrap) {
        await placeTrapSpell(cid, char, casterName, spell, originGx, originGy);
        return;
      }

      // Self-buff spells (Divine Smite, Divine Favor, Zephyr Strike, Thunderous/Searing Smite,
      // ...) don't resolve now — they queue extra effects for this caster's next weapon hit
      // this turn. Damage-only smites (Divine Smite) apply unconditionally; smites with a
      // `save` also carry their condition/push effects and any `gatedBySave` hooks, resolved
      // by a save the TARGET rolls the instant the weapon hits (Thunderous Smite's push+Prone,
      // Searing Smite's Burning) — see the `pending.save` branch in combat:attack below.
      // ponytail: curse-style buffs that mark an enemy target over a duration (Hex, Hunter's
      // Mark) need target-lock + duration tracking, a different shape — not handled here yet.
      // Summons (Find Familiar) resolve here too, whatever their range — there's no target to pick.
      if (castsOnSelf(spell) && targetIds.length === 1 && targetIds[0] === casterId) {
        // Tear down whatever this caster was concentrating on BEFORE the hooks below register —
        // same reasoning as the autoHit/curse branch above: these hooks are also caster-owned, so
        // registering them first and breaking after would unregister the ones just added right
        // along with the old cast.
        if (requiresConcentration(spell)) await breakConcentration(cid, casterId);

        // tempHp effects (Armor of Agathys) apply immediately on cast rather than arming on the
        // next weapon hit like a smite's onHit damage does — there's no "hit" involved in
        // granting your own buff, and any hooks riding along (its retaliation damage) are the
        // same self-buff, not a separate next-hit payload, so they register right away too.
        const tempHpEffect = combat?.onHit?.find(e => e.type === 'tempHp');
        if (tempHpEffect) {
          const dice = resolveSpellDamageDice(tempHpEffect.scaling, char.level ?? 1, slotLevel) ?? tempHpEffect.scaling?.base;
          const participant = encounter.findParticipant(casterId);
          if (dice && participant?.isPlayer) grantTempHpToPlayer(cid, participant, rollDice(dice));
          if (combat?.hooks?.length) {
            await registerSpellHooks(getStateEngine(cid), combat.hooks, spell.name, {
              ownerId: casterId, casterId, casterLevel: char.level ?? 1, slotLevel,
              currentRound: encounter.currentRound?.number ?? 1,
              currentWorldTimeSecs: await getWorldTimeSecs(cid),
            });
          }
        } else if (combat?.onHit?.length || (combat?.save && combat.hooks?.some(h => h.gatedBySave))) {
          // Bundled to the caster's next weapon hit this turn (Divine/Searing/Thunderous/Wrathful
          // Smite, Hail of Thorns) — an onHit bonus-damage effect, or save-gated hooks alone (Ensnaring
          // Strike's vines). Any hooks riding along (Searing Smite's Burning) resolve at that same hit, not now.
          const bonuses = pendingWeaponBonuses.get(cid) ?? {};
          bonuses[casterId] = { ...pendingBonusFor(char, spell, slotLevel), chargeOnHit: true };
          pendingWeaponBonuses.set(cid, bonuses);
          if (combat?.auraColor) {
            toFight(encounter).emit('combat:effect:aura:start', { casterId, casterName, color: combat.auraColor, style: combat.auraStyle });
          }
        } else if (combat?.hooks?.length) {
          // Passive self-buff with no weapon-hit payload (Mage Armor, Protection from Evil and
          // Good) — nothing to bundle to a future attack, so the hook(s) apply the moment this is
          // cast, same as the tempHp branch above.
          await registerSpellHooks(getStateEngine(cid), combat.hooks, spell.name, {
            ownerId: casterId, casterId, casterLevel: char.level ?? 1, slotLevel,
            currentRound: encounter.currentRound?.number ?? 1,
            currentWorldTimeSecs: await getWorldTimeSecs(cid),
            casterAbilityMod: statMod(char.stats[spellcastingAbilityFor(char, spell.name)]),
            // The spell save DC a hook rolls against later (Disguise Self's Investigation check) — a hook that needs one is dropped without it.
            dc: 8 + (char.proficiencyBonus ?? 2) + statMod(char.stats[spellcastingAbilityFor(char, spell.name)]) + dcBonusFor(getStateEngine(cid), casterId),
            chosenDamageType,
            heldWeaponId: char.equipment?.mainHand,
          });
          if (combat.grantsWeapon) await grantWeapon(cid, casterId, combat.grantsWeapon, spell.name);
          if (combat.dashOnCast) {
            const sid = playerSocketIds.get(casterId);
            if (sid) io.to(sid).emit('movement:granted', { ft: await dashFtFor(cid, char) });
          }
        } else {
          // Pure narrative self-cast (Detect Magic, Detect Evil and Good, ...) — no mechanical
          // resolution of its own, just the announcement so the table knows it's active and the
          // GM can narrate what it senses. Previously fell through to a silent no-op here.
          await revealToCaster(cid, casterId, casterName, spell, targetIds);
          if (combat?.grantsItem) await grantItem(cid, casterId, combat.grantsItem, spell);
          if (combat?.grantsWeapon) await grantWeapon(cid, casterId, combat.grantsWeapon, spell.name);
          if (combat?.grantsCompanion) {
            await grantCompanion(cid, casterId, casterName, companionFor(char, spell, familiar, await expiryOf(cid, spell)));
            await rememberFamiliar(cid, casterId, familiar);
          }
          if (combat?.followingObject) await placeFollowingObject(cid, casterId, casterName, combat.followingObject, spell);
          const msg = { text: `${casterName} casts ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
          void postChat(cid, msg, [casterId]);
        }
        // Self-buff concentration spells (Detect Magic, Antimagic Field, ...) previously
        // returned above without starting concentration — harmless while none of them had
        // `hooks` a break needed to tear down, but wrong the moment one is cast alongside
        // another concentration spell (2024 rules auto-end the older one).
        if (requiresConcentration(spell)) {
          await startConcentrating(cid, casterId, spell.name, [casterId]);
        }
        return;
      }

      const engine = getStateEngine(cid);

      // No attack roll, no save — every target simply gets the effect (Hunter's Mark, Magic
      // Missile, Bless/Aid). Two shapes share this branch:
      //  - autoHit (Hunter's Mark, Witch Bolt redirects): the CASTER owns any hooks — it's their
      //    mark/bolt tracking a target, torn down if the caster loses concentration.
      //  - plain no-save buffs (Bless, Aid): each TARGET owns their own hook — it's their
      //    buff, not the caster's — and concentration links to every buffed ally, not the caster.
      // Multiple targets (Magic Missile's darts, Bless's up to three allies) resolve one at a
      // time, staggered, rather than all landing in the same instant.
      if (combat?.obscuresArea && originGx !== undefined && originGy !== undefined) {
        const base = combat.area ?? { shape: 'sphere' as const, size: 20, origin: 'point' as const };
        const grown = { ...base, size: base.size + (combat.areaGrowthPerSlotFt ?? 0) * Math.max(0, slotLevel - spell.level) };
        placeHazardCells(cid, { gx: originGx, gy: originGy }, grown, { obscures: true, durationRounds: combat.obscuresArea.durationRounds }, encounter, { casterId, name: spell.name }, combat.hazardVisual);
        const msg = { text: `${casterName} casts ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
        void postChat(cid, msg, [casterId]);
      }

      if (combat?.placesIllusion && originGx !== undefined && originGy !== undefined) {
        // Tear the old spell down first: its concentration ends its own image, and this cast's image must not go with it.
        if (requiresConcentration(spell)) await breakConcentration(cid, casterId);
        placeIllusion(cid, casterName, casterId, 8 + (char.proficiencyBonus ?? 2) + statMod(char.stats[spellcastingAbilityFor(char, spell.name)]) + dcBonusFor(engine, casterId), spell.name, combat.area?.size ?? 5, originGx, originGy, combat.movesIllusion?.rangeFt);
        const msg = { text: `${casterName} casts ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
        void postChat(cid, msg, [casterId]);
      }

      if (combat?.revealsSpells) await revealToCaster(cid, casterId, casterName, spell, targetIds);

      if (combat?.autoHit || !combat?.save) {
        const hookOwnerIsCaster = !!combat?.autoHit;
        const healAbility = spellcastingAbilityFor(char, spell.name);
        const healAbilityMod = statMod(char.stats[healAbility]);
        // Computed even for spells with no save of their own — a plain-hooks spell can still
        // carry a hook that rolls its own save later (Sanctuary's sanctuaryWard, read via ctx.dc
        // same as recurringDamage's saveToEnd), frozen at the caster's stats now same as any DC.
        const dc = 8 + (char.proficiencyBonus ?? 2) + statMod(char.stats[healAbility]) + dcBonusFor(engine, casterId);
        const currentWorldTimeSecs = combat?.hooks?.length ? await getWorldTimeSecs(cid) : undefined;
        // Tear down whatever this caster was concentrating on BEFORE registering this cast's
        // hooks below — startConcentrating does this too, but only after the loop, by which point
        // a caster-owned hook (Hunter's Mark, Hex) just registered for a NEW target would already
        // be unregistered right along with the old one: unregisterBySource can't tell "the hook
        // this redirect just created" apart from "the hook this redirect is replacing" since both
        // share the same ownerId+spellName. Breaking first makes the loop's registerSpellHooks
        // calls below the only ones left standing.
        if (requiresConcentration(spell)) await breakConcentration(cid, casterId);

        // Curses that target-lock via a caster-owned hook (Hunter's Mark, Hex) — captured here so
        // the "marked" token icon can be raised once concentration is confirmed below.
        let markedTarget: { targetId: string; targetName: string } | undefined;
        const cursedIds: string[] = [];
        let first = true;
        // A spell that names its target count (Magic Missile's darts, Bless's three) gets no more than the slot buys.
        // A spell that only lays terrain (Fog Cloud) has nothing to do to the creatures inside it.
        const terrainOnly = !!combat?.obscuresArea && !combat.hooks?.length && !combat.onHit?.length;
        const picked = terrainOnly ? [] : combat?.targetsMax !== undefined && !combat.area ? targetIds.slice(0, spellTargetCount(spell, slotLevel, char.level ?? 1).max) : targetIds;
        for (const targetId of picked) {
          if (!first) await sleep(500);
          first = false;
          if (encounter.ended) return;

          const participant = encounter.findParticipant(targetId);
          if (!participant || participant.isDead()) continue;

          if (combat?.stabilizesTarget) await stabilizeParticipant(cid, participant);

          if (combat?.hooks?.length) {
            // A mark is the caster's (Hex's extra damage), but a curse on the creature itself belongs to it (Hex's check Disadvantage).
            const hookCtx = { casterId, casterLevel: char.level ?? 1, slotLevel, currentRound: encounter.currentRound?.number ?? 1, dc, currentWorldTimeSecs, casterAbilityMod: healAbilityMod, chosenDamageType, chosenSkill, chosenAbility };
            await registerSpellHooks(engine, combat.hooks.filter(h => !hookOwnerIsCaster || !h.onTarget), spell.name, {
              ...hookCtx, ownerId: hookOwnerIsCaster ? casterId : targetId, markedTargetId: hookOwnerIsCaster ? targetId : undefined,
            });
            const cursed = hookOwnerIsCaster ? combat.hooks.filter(h => h.onTarget) : [];
            if (cursed.length) {
              await registerSpellHooks(engine, cursed, spell.name, {
                ...hookCtx, ownerId: targetId, targetCreatureType: participant.isPlayer ? 'Humanoid' : (participant.creature?.creatureType ?? 'Humanoid'),
              });
              cursedIds.push(targetId);
            }
            if (hookOwnerIsCaster) markedTarget = { targetId, targetName: participant.name };
          }

          // Instant auto-hit damage on the spot (Witch Bolt redirects, Magic Missile darts) — no
          // roll, applies immediately rather than waiting on a hook, so redirecting to a new
          // target each activation needs no persistent mark to track.
          const targetType: CreatureType = participant.isPlayer ? 'Humanoid' : (participant.creature?.creatureType ?? 'Humanoid');
          const rolledDamage = rollApplicableDamage(combat?.onHit, targetType, char.level ?? 1, slotLevel, chosenDamageType);
          if (rolledDamage) {
            const dmgCtx = await engine.trigger('beforeDamage', {
              sourceId: casterId, targetId, targetName: participant.name,
              amount: rolledDamage.total, damageType: rolledDamage.damageType, sourceName: spell.name,
            });
            const damage = Math.max(0, dmgCtx.amount);
            if (participant.isPlayer) {
              await applyDamageToPlayer(cid, participant, damage, { sourceId: casterId, damageType: rolledDamage.damageType });
            } else if (participant.creature) {
              await applyDamageToCreature(cid, targetId, damage, { sourceId: casterId, damageType: rolledDamage.damageType });
            }
            await engine.trigger('afterDamage', dmgCtx);
            const visual = impactVisualFor(spell.combat, rolledDamage.damageType);
            toFight(encounter).emit('combat:effect:impact', { targetId, targetName: participant.name, color: visual.color, style: visual.style });
          }

          const rolledHeal = rollApplicableHeal(combat?.onHit, char.level ?? 1, slotLevel, healAbilityMod);
          if (rolledHeal) {
            if (participant.isPlayer) {
              applyHealingToPlayer(cid, participant, targetId, rolledHeal.total, spell.name);
            } else if (participant.creature) {
              applyHealingToCreature(cid, targetId, rolledHeal.total);
            }
          }

          const verb = rolledDamage ? 'hits' : rolledHeal ? 'heals' : (hookOwnerIsCaster ? 'marks' : 'blesses');
          console.log(`[spell-mark] ${casterName} ${verb} ${participant.name} with ${spell.name}`);
          const msg = { text: `${casterName} ${verb} ${participant.name} with ${spell.name}.`, senderName: 'System', timestamp: Date.now() };
          void postChat(cid, msg, [casterId]);
        }

        if (requiresConcentration(spell)) {
          // The old concentration (if any) already came down before the loop above — this just
          // records the new one. startConcentrating's own breakConcentration call is a no-op here.
          await startConcentrating(cid, casterId, spell.name, hookOwnerIsCaster ? [casterId, ...cursedIds] : targetIds, [], undefined, concentrationSecsAt(spell, slotLevel));
          if (markedTarget) {
            encounter.marks.set(casterId, { ...markedTarget, spellName: spell.name });
            toFight(encounter).emit('combat:mark', { casterId, ...markedTarget, spellName: spell.name, active: true });
          }
        }
        return;
      }

      await engine.trigger('beforeSpellCast', {
        casterId, casterName, spellName: spell.name,
        spellLevel: spell.level, slotLevel, targetIds,
      });

      // Breath Weapon's DC is 8 + CON + PB (2024 PHB), not the class spellcasting ability.
      const casterSpellAbility = isBreath ? 'con' : spellcastingAbilityFor(char, spell.name);
      const casterAbilityMod = statMod(char.stats[casterSpellAbility]);
      const charProf = char.proficiencyBonus ?? 2;
      const dc = 8 + charProf + casterAbilityMod + dcBonusFor(engine, casterId);

      const saveAbility = combat?.save?.ability ?? casterSpellAbility;
      const halfOnSave = combat?.save?.halfOnSave ?? false;
      // A spell whose effect depends on the word chosen (Command) carries one hook set per word; the first word is the default.
      const command = combat?.commandEffects ? combat.commandEffects[chosenCommand ?? combat.commandOptions?.[0] ?? ''] ?? { hooks: [] } : undefined;
      const effectiveOnHit = combat?.onHit;
      const effectiveHooks = command?.hooks ?? combat?.hooks;

      // Entangle / Grease / Create Bonfire: the ground the spell lays — Difficult Terrain, and/or ground that makes whoever enters it or
      // ends a turn in it save (burning, or falling Prone). One set of cells carries both, so a cell is never drawn or pruned twice.
      const hazardArea = combat?.area ?? { shape: 'cube' as const, size: 10, origin: 'point' as const };
      const hazardOrigin = originGx !== undefined && originGy !== undefined ? { gx: originGx, gy: originGy } : undefined;
      const hz = combat?.hazardSave;
      const hzDmg = hz ? combat?.onHit?.find(e => e.type === 'damage') : undefined;
      const hzDice = hzDmg ? (resolveSpellDamageDice(hzDmg.scaling, char.level ?? 1, slotLevel) ?? hzDmg.scaling?.base) : undefined;
      const saveEffect = hz && (hzDice || hz.condition)
        ? { id: randomUUID(), ability: saveAbility, dc, dice: hzDice, damageType: hzDice ? hzDmg?.damageType ?? 'Fire' : undefined, condition: hz.condition, oncePerTurn: hz.oncePerTurn ?? true }
        : undefined;
      if (hazardOrigin && (combat?.difficultTerrain || saveEffect)) {
        placeHazardCells(cid, hazardOrigin, hazardArea, {
          multiplier: combat?.difficultTerrain?.multiplier, durationRounds: combat?.difficultTerrain?.durationRounds ?? hz?.durationRounds ?? 10, saveEffect,
        }, encounter, { casterId, name: spell.name }, combat?.hazardVisual);
        if (hz?.ignites) await igniteObjectsIn(cid, encounter, { gx: Math.round(originGx!), gy: Math.round(originGy!) }, hazardArea.size);
      }

      // "Flammable objects in the area that aren't worn or carried start burning" (Burning Hands): the template the caster aimed picks the props.
      if (combat?.ignitesFlammable && combat.area && originGx !== undefined && originGy !== undefined) {
        await igniteObjectsInArea(cid, encounter, combat.area, { gx: originGx, gy: originGy }, { gx: aimGx ?? originGx + 1, gy: aimGy ?? originGy }, combat.area.origin === 'self' || spellRangeFeet(spell) <= 0);
      }

      const chars = await listCharacters(cid);
      const outcomes: SpellSaveOutcome[] = [];
      const hookedTargetIds: string[] = [];
      const directConditions: { targetId: string; name: Condition }[] = [];
      const currentWorldTimeSecs = effectiveHooks?.length ? await getWorldTimeSecs(cid) : undefined;

      // "Each creature of your choice": only those hostile to the caster (see SpellCombatMeta.excludesAllies).
      const casterParticipant = encounter.findParticipant(casterId);
      const hostileToCaster = new Set(casterParticipant ? encounter.hostilesOf(casterParticipant).map(p => p.id) : []);
      // Forcing a saving throw is hostile: it ends a Friends the caster is holding (a new Friends replaces the old).
      await endHostilityCharms(cid, casterId);
      const hostileIds = combat?.excludesAllies && casterParticipant ? new Set(encounter.hostilesOf(casterParticipant).map(p => p.id)) : undefined;

      let firstTarget = true;
      // A spell that names its target count (Command, Charm Person, Bane) gets no more than the slot buys.
      // A thrown object's targets are whoever stands in its path, in flight order — not what the client listed.
      const launch = combat?.launchesObject ? planLaunch(cid, encounter, targetIds, combat.launchesObject.rangeFt) : undefined;
      let launchStruck: { id: string; damageRoll: number | undefined } | undefined;
      const savePicked = launch ? launch.creatureIds : combat?.targetsMax !== undefined && !combat.area ? targetIds.slice(0, spellTargetCount(spell, slotLevel, char.level ?? 1).max) : targetIds;
      await endTethersOnCasterTargets(cid, casterId, savePicked.filter(id => hostileToCaster.has(id))); // a spell on an enemy ends a Compelled Duel on anyone else
      for (const targetId of savePicked) {
        if (hostileIds && !hostileIds.has(targetId)) continue;
        if (combat?.excludesCaster && targetId === casterId) continue; // Earth Tremor: "each creature other than you"
        if (!firstTarget) await sleep(500);
        firstTarget = false;
        if (encounter.ended) return;

        const participant = encounter.findParticipant(targetId);
        if (!participant || participant.isDead()) continue;

        let targetChar: Character | undefined;
        if (participant.isPlayer) {
          targetChar = chars.find(c => c.id === targetId || c.name === participant.name);
          if (!targetChar) continue;
        }
        const saveStats = targetChar?.stats ?? participant.creature?.stats;
        if (!saveStats) continue;
        // Cover from wherever the effect starts (2024 PHB): Total cover shields the target entirely;
        // Half/Three-Quarters add to a Dexterity save unless the spell ignores cover (Sacred Flame).
        const effectOrigin = effectOriginCell(combat, originGx, originGy, positionsOf(cid, casterName)[casterName]);
        const coverEffect = effectOrigin
          ? coverSaveEffect(cid, effectOrigin, participant.isPlayer ? participant.name : participant.id, saveAbility, !!combat?.ignoresCover, [casterName])
          : { blocked: false, modifiers: [] };
        if (coverEffect.blocked) continue;
        // Same modifier set every other save reads (rollSave) — Bless/Bane/Mind Sliver included.
        let breakdown = rollSave(engine, targetId, saveStats, targetChar ?? participant.creature ?? {}, targetChar, saveAbility, combat?.advantageIfFighting && hostileToCaster.has(targetId) ? [adv(`${casterName} is fighting it`)] : [], effectConditions(effectiveOnHit, effectiveHooks), coverEffect.modifiers);
        const d20 = keptDie(breakdown);
        const saveBonus = breakdown.total - d20;
        // Friends: automatic success against a non-Humanoid, against someone you're fighting, or on a
        // repeat cast within the cooldown. The roll above still shows, but cannot fail.
        const gateType: CreatureType = participant.isPlayer ? 'Humanoid' : (participant.creature?.creatureType ?? 'Humanoid');
        const autoSaveReason =
          combat?.affectsOnly && !combat.affectsOnly.includes(gateType) ? `${participant.name} isn't a ${combat.affectsOnly.join(' or ')}`
          : combat?.autoSavesIfHostile && hostileToCaster.has(targetId) ? `you're fighting ${participant.name}`
          : combat?.autoSavesIf && ((combat.autoSavesIf.species?.some(sp => sp === targetChar?.species || sp === participant.creature?.species || participant.name.toLowerCase().split(/\W+/).includes(sp.toLowerCase()))) || combat.autoSavesIf.creatureTypes?.includes(gateType)) ? `${participant.name} doesn't sleep or tire`
          : combat?.cooldownGameSecs && (engine.getHooksOwnedBy(targetId, 'castMarker') as CastMarkerHook[]).some(h => h.source === `${spell.name} (cooldown)` && h.casterId === casterId) ? `you've cast ${spell.name} on ${participant.name} too recently`
          : undefined;
        const saveCtx = await engine.trigger('beforeSave', {
          casterId, targetId, targetName: participant.name,
          targetIsPlayer: participant.isPlayer,
          spellName: spell.name,
          ability: saveAbility,
          dc,
          d20,
          saveBonus,
          total: d20 + saveBonus,
          saved: d20 + saveBonus >= dc,
          autoSucceeds: !!autoSaveReason,
        });
        if (encounter.ended) return;

        // Re-derived from the context, so a hook that moved the DC or the bonus is reflected
        // before afterSave (and everything downstream) reads the outcome.
        saveCtx.total = saveCtx.d20 + saveCtx.saveBonus;
        saveCtx.saved = saveCtx.total >= saveCtx.dc;
        breakdown = reconcile(breakdown, saveCtx.d20, saveCtx.saveBonus);
        await engine.trigger('afterSave', saveCtx);
        if (encounter.ended) return;
        // A reaction at this stage (Silvery Barbs rerolling the d20) may have changed the die.
        saveCtx.total = saveCtx.d20 + saveCtx.saveBonus;
        saveCtx.saved = saveCtx.total >= saveCtx.dc;
        breakdown = reconcile(breakdown, saveCtx.d20, saveCtx.saveBonus);

        const roll = saveCtx.d20;
        const total = saveCtx.total;
        if (autoSaveReason) console.log(`[spell-save] ${participant.name} automatically succeeds against ${spell.name} — ${autoSaveReason}`);
        // A boss may turn a failed save that would lay a condition into a success (combat/legendary.ts).
        const saved = saveCtx.saved || !!autoSaveReason || await legendaryResists(cid, participant.creature, effectConditions(effectiveOnHit, effectiveHooks).length > 0);
        console.log(`[spell-save] ${participant.name} vs ${spell.name} DC${saveCtx.dc}: d20=${roll}${fmtMod(saveCtx.saveBonus)}=${total} — ${saved ? 'SAVE' : 'FAIL'}`);

        // What was commanded, and whether it took.
        if (command && chosenCommand) {
          const cmdMsg = {
            text: saved ? `${participant.name} resists the command.` : `${participant.name} is commanded: "${chosenCommand}"!`,
            senderName: 'System', timestamp: Date.now(),
          };
          void postChat(cid, cmdMsg, [casterId]);
        }

        const targetType: CreatureType = participant.isPlayer ? 'Humanoid' : (participant.creature?.creatureType ?? 'Humanoid');
        const targetSize = participant.isPlayer && targetChar ? characterSize(targetChar) : (participant.creature?.size ?? 'Medium');
        const conditionEffects = (effectiveOnHit ?? []).filter(e => e.type === 'condition' && effectApplies(e, targetType, targetSize));
        const forcedMove = (effectiveOnHit ?? []).find(e => (e.type === 'push' || e.type === 'pull') && effectApplies(e, targetType, targetSize));

        // Lightning Lure-style pull: damage only lands if the pull actually ends the target
        // within requireEndWithinFt of the caster — resolved as a dry run here (same
        // deterministic resolveForcedMovement the real move below performs) purely to gate
        // damage; the token doesn't actually move until the block further down.
        let pullDamageGateOk = true;
        if (!saved && forcedMove?.distance && forcedMove.requireEndWithinFt !== undefined) {
          const positions0 = positionsOf(cid, casterName);
          const casterPos0 = positions0[casterName] ?? positions0[casterId];
          const targetPos0 = positions0[targetId] ?? positions0[participant.name];
          if (casterPos0 && targetPos0) {
            const dungeon0 = dungeonOf(cid, casterName);
            const occupied0 = takenCells(fightOf(cid, targetId), positions0, positions0[targetId] ? targetId : participant.name);
            const dryMove = resolveForcedMovement(
              dungeon0?.cells, occupied0, targetPos0.gx, targetPos0.gy, casterPos0.gx, casterPos0.gy,
              forcedMove.distance, forcedMove.type === 'pull' ? 'pull' : 'push',
              dungeon0 ? closedDoorCells(dungeon0, { forMovement: true }) : undefined, cellsOfId(cid, targetId),
            );
            const endDistFt = Math.max(Math.abs(dryMove.gx - casterPos0.gx), Math.abs(dryMove.gy - casterPos0.gy)) * 5;
            pullDamageGateOk = endDistFt <= forcedMove.requireEndWithinFt;
          }
        }

        let damage: number | undefined;
        let resistances: DamageContext['resistances'];
        // Toll the Dead's bigger die against a target already missing HP — a target-condition
        // swap of the whole onHit set rather than a stacking bonus, so it needs its own field
        // instead of reusing appliesIf (which sums every matching effect together).
        const woundedOnHit = combat?.onHitIfTargetMissingHp?.length && hpOf(participant) < maxHpOf(participant)
          ? combat.onHitIfTargetMissingHp : effectiveOnHit;
        const rolledDamage = rollApplicableDamage(woundedOnHit, targetType, char.level ?? 1, slotLevel);
        if (rolledDamage && (!saved || halfOnSave) && pullDamageGateOk) {
          const dmgCtx = await engine.trigger('beforeDamage', {
            sourceId: casterId, targetId, targetName: participant.name,
            amount: saved ? Math.floor(rolledDamage.total / 2) : rolledDamage.total,
            damageType: rolledDamage.damageType, sourceName: spell.name,
          });
          damage = Math.max(0, dmgCtx.amount);
          resistances = dmgCtx.resistances;

          // Both branches go through the shared appliers so a kill here clears turn order,
          // triggers the victory check, and fires onDown/onKill — the player branch used to
          // inline its own HP write and skipped all three.
          if (participant.isPlayer && targetChar) {
            await applyDamageToPlayer(cid, participant, damage, { charId: targetChar.id, sourceId: casterId, damageType: rolledDamage.damageType });
          } else if (participant.creature) {
            await applyDamageToCreature(cid, targetId, damage, { sourceId: casterId, damageType: rolledDamage.damageType });
          }
          await engine.trigger('afterDamage', dmgCtx);
        }

        const conditionsApplied = !saved
          ? conditionEffects.map(e => e.condition).filter((c): c is NonNullable<typeof c> => !!c)
          : undefined;

        if (conditionsApplied?.length) {
          for (const name of conditionsApplied) {
            await applyCondition(cid, targetId, name);
            // Linked to the concentration below so they end with the spell (clearing twice is harmless).
            directConditions.push({ targetId, name });
          }
        }

        // Lingering effects attach to whoever failed — Tasha's Caustic Brew coating a creature
        // in acid that ticks at the start of each of its turns until the spell ends.
        if (!saved && effectiveHooks?.length) {
          await registerSpellHooks(engine, effectiveHooks, spell.name, {
            ownerId: targetId,
            casterId,
            casterLevel: char.level ?? 1,
            slotLevel,
            currentRound: encounter.currentRound?.number ?? 1,
            targetCreatureType: targetType,
            dc,
            currentWorldTimeSecs,
          });
          hookedTargetIds.push(targetId);
        }
        // Friends: remember this cast so a repeat on the same creature inside the cooldown can't fail.
        if (combat?.cooldownGameSecs) {
          await registerSpellHooks(engine, [{ type: 'castMarker', duration: { until: 'gameTime', gameSecs: combat.cooldownGameSecs } }], `${spell.name} (cooldown)`, {
            ownerId: targetId, casterId, casterLevel: char.level ?? 1, slotLevel, currentRound: encounter.currentRound?.number ?? 1,
            currentWorldTimeSecs: await getWorldTimeSecs(cid),
          });
        }

        if (!saved && forcedMove?.distance) {
          const positions = positionsOf(cid, casterName);
          const casterPos = positions[casterName] ?? positions[casterId];
          const targetKey = positions[targetId] ? targetId : participant.name;
          const targetPos = positions[targetKey];
          if (casterPos && targetPos) {
            const dungeon = dungeonOf(cid, casterName);
            const occupied = takenCells(fightOf(cid, targetId), positions, targetKey);
            const doorBlocked = dungeon ? closedDoorCells(dungeon, { forMovement: true }) : undefined;
            // Infestation: a d4 picks the direction, and only a creature that can actually walk 5 ft goes anywhere.
            const moved = forcedMove.randomDirection
              ? ((await effectiveSpeedFor(cid, targetId, participant.creature?.speed ?? (targetChar ? speedFt(targetChar) : 30))) >= 5
                ? randomForcedStep(dungeon?.cells, occupied, targetPos.gx, targetPos.gy, rollDice('1d4'), doorBlocked)
                : targetPos)
              : resolveForcedMovement(
                dungeon?.cells, occupied, targetPos.gx, targetPos.gy, casterPos.gx, casterPos.gy,
                forcedMove.distance, forcedMove.type === 'pull' ? 'pull' : 'push', doorBlocked, cellsOfId(cid, targetId),
              );
            if (moved.gx !== targetPos.gx || moved.gy !== targetPos.gy) {
              positions[targetKey] = moved;
              toDungeonOf(cid, targetKey).emit('token:moved', { tokenId: targetKey, gx: moved.gx, gy: moved.gy });
            }
          }
        }

        // Dissonant Whispers: a target that fails must use its Reaction, if it has one, to run from the caster by the safest route.
        if (!saved && effectiveOnHit?.some(e => e.type === 'reactionMove') && participant.trySpend('reaction')) {
          emitResources(cid, participant);
          const fled = await compelledWalk(cid, participant, casterId, 'away', { safely: true });
          void postChat(cid, { text: fled ? `${participant.name} flees from ${casterName}.` : `${participant.name} has nowhere to flee.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
        }

        // Plays whenever the spell actually landed on this target — damage, or (on a failed
        // save) a lingering condition/hook/forced-move with no damage of its own (Faerie Fire).
        if (damage !== undefined || !saved) {
          const visual = impactVisualFor(spell.combat, rolledDamage?.damageType);
          toFight(encounter).emit('combat:effect:impact', { targetId, targetName: participant.name, color: visual.color, style: visual.style });
        }

        outcomes.push({
          targetId,
          targetName: participant.name,
          isPC: participant.isPlayer,
          roll,
          breakdown,
          total,
          dc,
          saved,
          damage,
          damageType: rolledDamage?.damageType,
          resistances,
          conditionsApplied,
          remainingHp: participant.isPlayer ? participant.currentHp : participant.creature?.currentHp,
          targetDead: participant.isDead(),
        });
        // "On a failed save, the object strikes the target and stops moving."
        if (launch && !saved) { launchStruck = { id: targetId, damageRoll: rolledDamage?.total }; break; }
      }

      // The object comes to rest, and takes the damage of whatever it struck — a creature or a wall.
      if (launch) {
        const hitDamage = launchStruck ? launchStruck.damageRoll : launch.hitSolid ? rollApplicableDamage(combat?.onHit, 'Construct', char.level ?? 1, slotLevel)?.total : undefined;
        await landObject(cid, launch, launchStruck?.id, hitDamage);
      }

      if (requiresConcentration(spell)) {
        await startConcentrating(cid, casterId, spell.name, hookedTargetIds, directConditions);
      }

      const result: SpellSaveResult = { casterName, spellName: spell.name, dc, saveAbility, slotLevel: spell.level, outcomes };
      toFight(encounter).emit('combat:spell:save:result', result);

      if (outcomes.length) {
        void (async () => {
          try {
            const config = await getConfig();
            if (!hasFeatureProvider(config, 'combatNarration')) return;
            const flavour = await generateSpellSaveFlavour(result, getFeatureProvider(config, 'combatNarration'));
            if (!flavour) return;
            const msg = { text: flavour, senderName: 'Combat', timestamp: Date.now() }; // per-hit flavour stays unvoiced — only the aftermath is narrated
            await postChat(cid, msg, [casterId]);
          } catch (err) { logError('index:combatFlavour', err); }
        })();
      }
}

export function registerCombatHandlers(ctx: JoinContext): void {
  const { socket, campaignId, charId } = ctx;

  socket.on('token:move', ({ tokenId, gx, gy }) => {
    // The mover's client already drew the token at gx/gy — every refusal below sends it back where
    // the server still has it, or that client shows it somewhere nobody else does.
    const refuse = () => {
      const at = positionsOf(campaignId, tokenId)[tokenId];
      if (at) socket.emit('token:moved', { tokenId, ...at });
    };
    void (async () => {
      if (!inSession(ctx)) return refuse();
      // Your own token, or a companion you own (Find Familiar, Unseen Servant) — nobody else's.
      const ownsToken = tokenId === ctx.player
        || fightOf(campaignId, tokenId)?.findParticipant(tokenId)?.ownerId === charId
        || (await loadPartyAllies(campaignId)).some(a => a.id === tokenId && a.ownerId === charId);
      if (!ownsToken) return refuse();
      if (fightOf(campaignId, tokenId)?.cinematic) return refuse(); // frozen for a boss finale
      if (!(await canMove(campaignId, tokenId))) return refuse();
      // Compelled Duel: no willing step to a space beyond the tether.
      const leash = tetherBlocks(campaignId, tokenId === ctx.player ? charId : tokenId, { gx, gy });
      if (leash) { socket.emit('combat:attack:blocked', { reason: leash }); return refuse(); }
      const dread = fearBlocks(campaignId, tokenId === ctx.player ? charId : tokenId, { gx, gy });
      if (dread) { socket.emit('combat:attack:blocked', { reason: dread }); return refuse(); }
      // A fight still being set up (sides, initiative — no turn order yet) holds everyone in it
      // where aggro caught them; the loading screen is already up (dungeon/runtime.ts's startDungeonCombat).
      const settingUp = fightOf(campaignId, tokenId);
      if (settingUp && !settingUp.turnOrder.length) return refuse();

      // Moves happen on the map the token is standing in — a player in a different dungeon, or out
      // in the open world, has no position here to move.
      const dungeon = dungeonOf(campaignId, tokenId);
      if (!dungeon) return;
      const positions = dungeon.positions ??= {};
      const origin = positions[tokenId];

      // Backstop for the client's own wall-aware drop gating — reject a destination no walkable
      // route reaches from the token's last known cell (or, with no known cell yet, that isn't
      // floor at all), rather than trusting whatever gx/gy the socket message carries. A shut
      // door blocks a route the same as a wall.
      const cells = dungeon.cells;
      if (cells) {
        const doorBlocked = closedDoorCells(dungeon, { forMovement: true });
        const route = origin ? findPath(cells, origin.gx, origin.gy, gx, gy, undefined, doorBlocked) : null;
        const blocked = origin
          ? !route
          : cells[gy]?.[gx] !== 1 || doorBlocked?.has(`${gx},${gy}`);
        if (blocked) return refuse();
        // Frightened is held to every step of the route, not just where it ends up.
        const dreadStep = route && fearBlocks(campaignId, tokenId === ctx.player ? charId : tokenId, { gx, gy }, route);
        if (dreadStep) { socket.emit('combat:attack:blocked', { reason: dreadStep }); return refuse(); }

        // A player can't drag their own token to a tile outside their own line of sight — a
        // GM-dragged creature/ally isn't gated (the GM already sees the whole map).
        if (connected.has(tokenId) && origin) {
          const sightBlocked = closedDoorCells(dungeon);
          const dist = Math.max(Math.abs(gx - origin.gx), Math.abs(gy - origin.gy));
          const visible = dist <= PLAYER_SIGHT_RADIUS && hasLineOfSight(cells, origin.gx, origin.gy, gx, gy, sightBlocked);
          if (!visible) return refuse();
        }
      }

      // A summoned creature its owner drags (Unseen Servant): commanded, leashed — see summonMoveGate.
      if (tokenId !== ctx.player) {
        const gate = await summonMoveGate(campaignId, tokenId, charId, origin, { gx, gy });
        if (gate === 'ended') return;
        if (gate) { socket.emit('combat:attack:blocked', { reason: gate }); return refuse(); }
      }
      positions[tokenId] = { gx, gy };
      toDungeon(campaignId, dungeon.id).except(socket.id).emit('token:moved', { tokenId, gx, gy });
      updateFollowers(campaignId, tokenId, gx, gy);
      // A grappler drags whoever they hold; any grapple now out of reach (the held creature was
      // dragged by the GM, say) ends.
      const moverFight = fightOf(campaignId, tokenId);
      const mover = moverFight?.turnOrder.find(p => p.id === tokenId || (p.isPlayer && p.name === tokenId));
      if (moverFight && mover) {
        if (origin) dragGrappled(campaignId, moverFight, mover, origin, { gx, gy });
        await endBrokenGrapples(campaignId, moverFight);
      }
      if (origin) void checkMovementTriggers(campaignId, tokenId, origin.gx, origin.gy, gx, gy);

      if (connected.has(tokenId)) {
        void checkDungeonProximity(campaignId, gx, gy, tokenId);
      } else {
        // A dragged companion token — the AI's own movement loop checks traps step-by-step as it
        // walks, but a manual drag jumps straight to the destination with no loop to hook, so it
        // needs its own check here. No-ops safely if tokenId isn't a live participant.
        const name = fightOf(campaignId, tokenId)?.findParticipant(tokenId)?.name ?? tokenId;
        void checkTrapAt(campaignId, gx, gy, tokenId, name, false);
      }
    })();
  });

  // A refused door or stairs click tells the clicker why and is logged — silent no-ops read as a
  // broken game (Castle Black: "I can't open the chamber door or go downstairs").
  const refuseMapUse = (what: string, reason: string | null) => {
    if (!reason) return;
    logDebug(`[dungeon] ${ctx.player} ${what} refused: ${reason}`);
    socket.emit('chat:message', { text: reason, senderName: 'System', timestamp: Date.now() });
  };
  // At 0 HP the character lies where they fell until healed: no doors, no stairs.
  const unconscious = async () => ((await getCharacter(campaignId, charId))?.currentHp ?? 1) <= 0 ? 'You\'re unconscious.' : null;

  socket.on('door:toggle', ({ doorId, characterName }) => {
    if (characterName !== ctx.player) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return refuseMapUse('door', 'Doors can only be used while a session is running.');
    void unconscious().then(down => down ?? toggleDoor(campaignId, doorId, characterName)).then(reason => refuseMapUse('door', reason));
  });

  socket.on('stairs:use', ({ stairsId, characterName }) => {
    if (characterName !== ctx.player) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return refuseMapUse('stairs', 'Stairs can only be used while a session is running.');
    void unconscious().then(down => down ?? useStairs(campaignId, stairsId, characterName)).then(reason => refuseMapUse('stairs', reason));
  });

  // Standing up from Prone costs half the creature's Speed in movement. The client owns the movement
  // pool and has already spent it; here the condition ends (refused at Speed 0, where you can't right yourself).
  socket.on('combat:stand', ({ targetId }) => {
    if (targetId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (async () => {
      const char = await getCharacter(campaignId, targetId);
      if (!char) return;
      if (await standUp(campaignId, targetId, speedFt(char)) === undefined) return;
      void postChat(campaignId, { text: `${char.name} gets back on their feet.`, senderName: 'System', timestamp: Date.now() }, [targetId]);
    })();
  });

  // Sleep: "someone within 5 feet of it takes an action to shake it out of the spell's effect".
  socket.on('combat:condition:wake', ({ actorId, targetId }) => {
    if (actorId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void resolveShake(campaignId, actorId, targetId);
  });

  // Player-initiated escape attempt (Ensnaring Strike/Entangle's "make a Strength (Athletics)
  // check to escape") — spends the actor's own action, unlike saveToEnd's automatic per-turn
  // reroll. targetId is always the escaping creature itself; RAW also lets a creature within
  // reach attempt it on someone else's behalf, not modeled here (no reach/adjacency check exists
  // for a non-attack action yet).
  socket.on('combat:condition:escape', ({ targetId, name }) => {
    if (targetId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (async () => {
      const cid = campaignId;
      if (!fightOf(cid, targetId)) return;

      // Burning (2024 hazard): an action to drop Prone and roll on the ground puts the fire out — no check.
      if (name === 'Burning') {
        if (!hasStandardBurning(cid, targetId) || !trySpendAction(cid, targetId, 'action')) return;
        await applyCondition(cid, targetId, 'Prone');
        await extinguishBurning(cid, targetId);
        const who = fightOf(cid, targetId)?.findParticipant(targetId)?.name ?? targetId;
        void postChat(cid, { text: `${who} drops and rolls — the flames go out.`, senderName: 'System', timestamp: Date.now() }, [targetId]);
        return;
      }

      await resolveHoldEscape(cid, targetId, targetId, name);
    })();
  });

  // The same check made for someone else — "a creature within reach of it" (Ensnaring Strike). The actor spends their own action.
  socket.on('combat:condition:free', ({ actorId, targetId, name }) => {
    if (actorId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void resolveHoldEscape(campaignId, actorId, targetId, name);
  });

  // Elevation tracker — a token/player's height off the ground (Feather Fall, falling damage).
  // No permission gate on who can set whose: GM narration ("you fall") and a player's own
  // Jump/climb both need to move it, same trust model as token:move.
  socket.on('combat:elevation:set', ({ targetId, elevationFt }) => {
    if (targetId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    if (!fightOf(campaignId, targetId)) return;
    void applyElevationChange(campaignId, targetId, elevationFt);
  });

  // Client owns movement math; this mirror exists only so a refresh mid-turn can restore it.
  socket.on('combat:movement:sync', ft => {
    const me = fightOf(campaignId, charId)?.findParticipant(charId);
    if (me && me.id === fightOf(campaignId, charId)?.currentActor?.id && Number.isFinite(ft)) me.movementRemainingFt = Math.max(0, ft);
  });

  // Disengage — makes this actor's movement not provoke Opportunity Attacks for the rest of
  // their turn (checkOpportunityAttacks reads Participant.disengaging directly, no hook needed).
  socket.on('combat:disengage', ({ actorId }) => {
    if (actorId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    const participant = fightOf(campaignId, actorId)?.findParticipant(actorId);
    if (participant) participant.disengaging = true;
  });

  // Dash/Dodge/Disengage/Hide — CombatDock's handleStandardAction marks its own action pip spent
  // immediately for every one of these (all four cost the same action), but that's local-only
  // unless this also spends the action here: the server is the resource authority (see
  // emitResources), and the next thing that queries it (e.g. a bonus-action offhand attack) would
  // otherwise report the action as still available and stomp the client's spend, making it look
  // like it "returned". Disengage/Dash additionally dispatch their own follow-up event for the
  // side effect that's actually theirs (disengaging flag / bonus movement) — this only owns the
  // shared action spend.
  socket.on('combat:standardAction:used', ({ actorId, key, effect }) => {
    if (actorId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    if (!trySpendAction(campaignId, actorId, 'action')) return;
    if (key === 'hide') void hideSelf(campaignId, actorId);
    if (key === 'dash') {
      void getCharacter(campaignId, actorId).then(async char => socket.emit('movement:granted', { ft: char ? await dashFtFor(campaignId, char) : 30 }));
      return;
    }
    if (!effect) return;
    const participant = fightOf(campaignId, actorId)?.findParticipant(actorId);
    if (!participant || participant.activeEffects.includes(effect)) return;
    participant.activeEffects.push(effect);
    emitResources(campaignId, participant);
  });

  // A HUD action a spell unlocked (Jump). The hook says what is on offer; "once on each of its turns" is the server's to count,
  // marked on the participant (cleared with the rest of its turn's effects) so a reload or a second client can't use it twice.
  socket.on('combat:unlock:use', ({ actorId, action }) => {
    if (actorId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    const refuse = (reason: string) => socket.emit('combat:attack:blocked', { reason });
    const hook = (getStateEngine(campaignId).getHooksOwnedBy(actorId, 'actionUnlock') as ActionUnlockHook[]).find(h => h.action === action && h.activeNow(getStateEngine(campaignId)));
    if (!hook?.grantsMovementFt) return refuse(`You have no ${action} to use`);
    const participant = fightOf(campaignId, actorId)?.findParticipant(actorId);
    if (!participant) return;
    const mark = `Used ${action}`;
    if (hook.oncePerTurn && participant.activeEffects.includes(mark)) return refuse(`You can ${action} once on each of your turns`);
    if (hook.oncePerTurn) { participant.activeEffects.push(mark); emitResources(campaignId, participant); }
    socket.emit('movement:granted', { ft: hook.grantsMovementFt });
  });

  // Illusion detection (Disguise Self) — works with or without active combat, same as casting
  // the spell itself does. Results go only to the investigator's own socket: RAW's "you see
  // through it" is knowledge specific to them, not a public reveal to the whole table.
  socket.on('combat:illusion:investigate', ({ targetId, investigatorId }) => {
    if (investigatorId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (async () => {
      const cid = campaignId;
      // A placed illusion (Minor Illusion): the Study action, Investigation against the caster's save DC.
      const placed = dungeonOf(cid, ctx.player ?? '')?.entities.find(e => e.id === targetId && e.illusion);
      if (placed?.illusion) {
        if (placed.illusion.casterId === investigatorId) return; // you know your own image for what it is
        const dungeon = dungeonOf(cid, ctx.player ?? '')!;
        const dc = placed.illusion.dc ?? 10;
        if (placed.illusion.seenBy.includes(investigatorId)) return;
        if (fightOf(cid, investigatorId) && !trySpendAction(cid, investigatorId, 'action')) return;
        const check = await rollSkillCheck(cid, investigatorId, 'Investigation', dc);
        if (check.succeeded) {
          placed.illusion.seenBy = [...placed.illusion.seenBy, investigatorId];
          void saveDungeon(cid, dungeon);
          broadcastDungeon(cid, dungeon);
        }
        const sid = playerSocketIds.get(investigatorId);
        if (sid) io.to(sid).emit('combat:illusion:investigate:result', { targetId, targetName: placed.name, tags: [{ tagName: 'Illusion', succeeded: check.succeeded, roll: check.roll, bonus: check.bonus, total: check.total, dc, breakdown: check.breakdown }] });
        void postChat(cid, { text: check.succeeded ? `You study the ${placed.name} and see through it — it is an illusion, and it grows faint to you.` : `You study the ${placed.name} but can't tell what's wrong with it.`, senderName: 'System', timestamp: Date.now() }, [investigatorId]);
        return;
      }
      // The Study action is spent whether or not there is anything to find — a refusal to spend it would give the disguise away.
      // A player's token is clicked by name; the disguise hooks are owned by their id.
      const studiedId = fightOf(cid, investigatorId)?.findParticipant(targetId)?.id ?? targetId;
      if (studiedId === investigatorId) return;
      if (fightOf(cid, investigatorId) && !trySpendAction(cid, investigatorId, 'action')) return;
      const tags = await investigateIllusion(cid, studiedId, investigatorId);
      const targetName = fightOf(cid, studiedId)?.findParticipant(studiedId)?.name
        ?? (await getCharacter(cid, studiedId))?.name ?? targetId;
      const sid = playerSocketIds.get(investigatorId);
      if (tags.length && sid) io.to(sid).emit('combat:illusion:investigate:result', { targetId: studiedId, targetName, tags });
      const seen = tags.filter(t => t.succeeded).map(t => t.tagName.toLowerCase());
      void postChat(cid, { text: seen.length ? `You study ${targetName} and see through the illusion: they are ${seen.join(', ')}.` : `You study ${targetName} but notice nothing amiss.`, senderName: 'System', timestamp: Date.now() }, [investigatorId]);
    })();
  });

  // Silent Image: "As a Magic action, you can cause the image to move to any spot within range."
  socket.on('combat:illusion:move', ({ illusionId, gx, gy }) => {
    if (!inSession(ctx)) return;
    void (async () => {
      const cid = campaignId;
      const dungeon = dungeonOf(cid, ctx.player ?? '');
      const entity = dungeon?.entities.find(e => e.id === illusionId && e.illusion?.casterId === charId);
      const rangeFt = entity?.illusion?.moveRangeFt;
      const from = positionsOf(cid, ctx.player ?? '')[ctx.player ?? ''];
      if (!dungeon || !entity || !rangeFt || !from) return;
      if (Math.max(Math.abs(gx - from.gx), Math.abs(gy - from.gy)) * 5 > rangeFt) return;
      if (fightOf(cid, charId) && !trySpendAction(cid, charId, 'action')) return;
      moveIllusion(cid, dungeon, entity, gx, gy);
    })();
  });

  socket.on('combat:attack', ({ cleave, ...payload }: { attackerId: string; attackerName: string; targetId: string; weapon: Weapon; bonusSpell?: Spell; bonusSpellDamageType?: string; bonusSpellSlotLevel?: number; isOffhand?: boolean; actionType?: 'action' | 'bonusAction'; useInspiration?: boolean; unarmedMode?: UnarmedMode; targetPart?: string; cleave?: boolean }) => {
    if (payload.attackerId !== charId || payload.attackerName !== ctx.player) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (cleave ? resolveCleave(campaignId, payload) : resolvePlayerAttack(campaignId, payload));
  });

  socket.on('combat:attack:preview', (payload, ack) => {
    if (typeof ack !== 'function') return;
    void previewPlayerAttack(campaignId, charId, ctx.player, payload).then(p => ack(p ?? null), () => ack(null));
  });

  // Letting go of a grapple is free (2024 PHB) — only the grappler can release their own hold.
  socket.on('combat:grapple:release', ({ grapplerId, targetId }) => {
    if (grapplerId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (async () => {
      const held = fightOf(campaignId, grapplerId)?.findCreature(targetId);
      if (grapplerOf(held?.conditions) === grapplerId) await releaseGrapple(campaignId, targetId);
    })();
  });

  socket.on('character:familiar:delete', ({ characterId, name }) => {
    if (characterId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    void (async () => {
      if (typeof name !== 'string') return;
      const key = name.toLowerCase();
      const updated = await updateCharacter(campaignId, characterId, c => ({ ...c, familiars: (c.familiars ?? []).filter(f => f.name.toLowerCase() !== key) }));
      const sid = playerSocketIds.get(characterId);
      if (sid && updated) io.to(sid).emit('character:familiars:update', { characterId, familiars: updated.familiars ?? [] });
    })();
  });

  // Pact of the Blade: conjure a pact weapon (or bond a carried magic one) into the main hand —
  // a Bonus Action mid-fight, free outside one. The old conjured weapon vanishes; a bonded magic
  // weapon just stops being the pact weapon. ponytail: RAW also ends the bond after a minute more
  // than 5 ft from the weapon, or on death — neither tracked; re-bonding is the only way it ends.
  socket.on('combat:pact:bond', ({ characterId, weaponId, itemId, damageType }) => {
    if (characterId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (async () => {
      const cid = campaignId;
      const char = await getCharacter(cid, characterId);
      if (!char?.invocations?.includes('Pact of the Blade')) return;
      if (damageType && !(PACT_WEAPON_DAMAGE_TYPES as readonly string[]).includes(damageType)) return;
      const template = weaponId ? PACT_WEAPON_CHOICES.find(w => w.id === weaponId) : undefined;
      const carried = itemId ? char.inventory?.find(i => i.id === itemId) : undefined;
      // RAW bonds by touch only with a magic weapon; an attack bonus is this app's only magic marker.
      const bondable = carried && isWeapon(carried) && carried.range <= 10 && (carried.attackBonus ?? 0) > 0 ? carried : undefined;
      const weapon = template ? { ...template, id: randomUUID(), name: `Pact ${template.name}`, type: 'weapon' as const } : bondable;
      if (!weapon) return;
      if (fightOf(cid, characterId) && !trySpendAction(cid, characterId, 'bonusAction')) return;

      const dropId = char.pactWeapon?.conjured && char.pactWeapon.itemId !== weapon.id ? char.pactWeapon.itemId : undefined;
      const pactWeapon = { itemId: weapon.id, conjured: !!template, ...(damageType ? { damageType } : {}) };
      const prevMain = char.inventory?.find(i => i.id === char.equipment?.mainHand);
      const equipment = { ...char.equipment, mainHand: weapon.id };
      // Two-handed takes the off hand too; freeing it from a two-hander (or the vanished weapon) empties it.
      if (weapon.twoHanded) equipment.offHand = weapon.id;
      else if (equipment.offHand === dropId || (prevMain && isWeapon(prevMain) && prevMain.twoHanded && equipment.offHand === prevMain.id)) delete equipment.offHand;
      await updateCharacter(cid, characterId, c => ({
        ...c,
        inventory: [...(c.inventory ?? []).filter(i => i.id !== dropId), ...(template ? [weapon] : [])],
        equipment,
        pactWeapon,
      }));

      const sid = playerSocketIds.get(characterId);
      if (sid && dropId) io.to(sid).emit('character:inventory:remove', { itemId: dropId, quantity: 0 });
      if (sid && template) io.to(sid).emit('character:inventory:add', [weapon]);
      for (const slot of ['mainHand', 'offHand'] as const) {
        io.to(campaignRoom(cid)).emit('character:equipment:update', { characterId, slot, itemId: equipment[slot] ?? null });
      }
      io.to(campaignRoom(cid)).emit('character:pactWeapon:update', { characterId, pactWeapon });
      const verb = template ? 'conjures' : 'bonds with';
      void postChat(cid, { text: `${char.name} ${verb} ${weapon.name}${damageType ? ` (${damageType})` : ''}.`, senderName: 'System', timestamp: Date.now() }, [characterId]);
    })();
  });

  // Pact of the Chain: forgo your attack (the Attack action, one attack at this level) so your
  // familiar makes one attack with its Reaction. It must already be within 5 ft of the target.
  socket.on('combat:familiar:attack', ({ attackerId, targetId }) => {
    if (attackerId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (async () => {
      const cid = campaignId;
      const encounter = fightOf(cid, attackerId);
      const char = await getCharacter(cid, attackerId);
      if (!encounter || !char?.invocations?.includes('Pact of the Chain')) return;
      const block = (reason: string) => {
        const sid = playerSocketIds.get(attackerId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason });
      };
      const familiar = encounter.turnOrder.find(p => p.ownerId === attackerId && !p.isDead() && p.creature?.reactionAttack);
      const atk = familiar?.creature?.reactionAttack;
      const target = encounter.findParticipant(targetId);
      if (!familiar?.creature || !atk) return block('No familiar with an attack in this fight');
      if (!target || target.isDead()) return;
      const positions = positionsOf(cid, attackerId);
      const fpos = positions[familiar.id];
      const tpos = positions[target.isPlayer ? target.name : target.id];
      if (!fpos || !tpos || Math.max(Math.abs(fpos.gx - tpos.gx), Math.abs(fpos.gy - tpos.gy)) > 1) {
        return block(`${familiar.name} must be within 5 ft of ${target.name}`);
      }
      if (!familiar.hasResource('reaction')) return block(`${familiar.name} has already used its Reaction`);
      if (!trySpendAction(cid, attackerId, 'action')) return;
      familiar.trySpend('reaction');
      emitResources(cid, familiar);
      await resolveCreatureAttack(cid, familiar, familiar.creature, atk, target, positions, tpos);
    })();
  });

  // Spell attack (e.g. Fire Bolt, or Spellfire Flare's blasts) — mirrors combat:attack but
  // uses the caster's spellcasting modifier for the attack roll and adds no stat mod to damage.
  // One attack roll per entry in targetIds — most spells send a single entry (spellTargetCount
  // defaults to {min:1,max:1}), darts/blasts send one per accumulated target, and Chaos
  // Bolt/Chromatic Orb's dice-triggered leap pushes extra entries onto the queue mid-resolution.
  socket.on('combat:spell:attack', (payload: { casterId: string; casterName: string; targetIds: string[]; spell: Spell; slotLevel: number; chosenDamageType?: string; targetPart?: string }) => {
    if (payload.casterId !== charId || payload.casterName !== ctx.player) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void resolvePlayerSpellAttack(campaignId, payload);
  });

  socket.on('combat:spell:cast', payload => {
    if (payload.casterId !== charId || payload.casterName !== ctx.player) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void resolvePlayerSpellCast(campaignId, payload);
  });

  // Generic "use ability" action — see resolvePlayerAbilityUse.
  socket.on('combat:ability:use', ({ casterId, casterName, abilityKey, targetId, chosenItem, chosenAmount, cureCondition }: { casterId: string; casterName: string; abilityKey: string; targetId?: string; chosenItem?: string; chosenAmount?: number; cureCondition?: boolean }) => {
    if (casterId !== charId || casterName !== ctx.player) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void resolvePlayerAbilityUse(campaignId, { casterId, abilityKey, targetId, chosenItem, chosenAmount, cureCondition });
  });

  socket.on('combat:reaction:respond', ({ requestId, spellName }) => {
    resolveReaction(requestId, spellName, socket.id);
  });

  socket.on('combat:alert:select', ({ characterId, targetId }) => {
    if (characterId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    const encounter = fightOf(campaignId, characterId);
    if (encounter) updateAlertSelection(encounter, characterId, targetId);
  });

  socket.on('combat:alert:resolve', ({ characterId, targetId }) => {
    if (characterId !== charId) return; // the socket's own character only (socketHandlers/index.ts)
    const encounter = fightOf(campaignId, characterId);
    if (encounter) resolveAlertPause(campaignId, encounter, characterId, targetId);
  });

  // Origin feat Healer: Utilize action, expend a Healer's Kit use to tend an ally within 5ft.
  // That ally spends one of their own Hit Dice, rolled here (rerollable once on a 1) + the
  // healer's Proficiency Bonus. Hit Dice only exist for player characters, so the target must be one.
  socket.on('combat:healerKit:use', ({ casterId, casterName, targetId }) => {
    if (casterId !== charId || casterName !== ctx.player) return; // the socket's own character only (socketHandlers/index.ts)
    if (!inSession(ctx)) return;
    void (async () => {
      const cid = campaignId;
      const encounter = fightOf(cid, casterId);
      if (!encounter) return;

      const char = await getCharacter(cid, casterId);
      if (!char || !hasOriginFeat(char, 'Healer')) return;
      const kit = char.inventory?.find(i => i.name === "Healer's Kit" && i.quantity > 0);
      if (!kit) return;

      const casterParticipant = encounter.findParticipant(casterId);
      const targetParticipant = encounter.findParticipant(targetId);
      if (!casterParticipant || casterParticipant.isDead() || !targetParticipant || targetParticipant.isDead() || !targetParticipant.isPlayer) return;

      const positions = positionsOf(cid, casterId);
      const casterPos = positions[casterParticipant.name] ?? positions[casterId];
      const targetPos = positions[targetParticipant.name] ?? positions[targetId];
      if (!casterPos || !targetPos || Math.max(Math.abs(casterPos.gx - targetPos.gx), Math.abs(casterPos.gy - targetPos.gy)) > 1) return;

      const targetChar = await getCharacter(cid, targetId);
      if (!targetChar) return;
      const dieSize = hitDiceLeft(targetChar)[0];
      if (!dieSize) return;

      if (!trySpendAction(cid, casterId, 'action')) return;

      const quantity = kit.quantity - 1;
      await updateCharacter(cid, casterId, c => ({
        ...c,
        inventory: quantity > 0
          ? (c.inventory ?? []).map(i => i.id === kit.id ? { ...i, quantity } : i)
          : (c.inventory ?? []).filter(i => i.id !== kit.id),
      }));
      const casterSid = playerSocketIds.get(casterId);
      if (casterSid) io.to(casterSid).emit('character:inventory:remove', { itemId: kit.id, quantity: Math.max(0, quantity) });

      const healAmount = rollDiceRerollLow(`1d${dieSize}`, 1) + (char.proficiencyBonus ?? 2);
      await updateCharacter(cid, targetId, c => ({ ...c, hitDiceUsed: (c.hitDiceUsed ?? 0) + 1 }));
      applyHealingToPlayer(cid, targetParticipant, targetId, healAmount, 'Healer');

      const msg = { text: `${casterName} tends to ${targetParticipant.name} with a Healer's Kit, restoring ${healAmount} HP.`, senderName: 'System', timestamp: Date.now() };
      void postChat(cid, msg, [casterId]);
    })();
  });

  socket.on('combat:turn:end', () => {
    const encounter = fightOf(campaignId, charId);
    const actor = encounter?.currentActor;
    console.log(`[turn] combat:turn:end received — currentActor=${actor?.name ?? 'none'} isPlayer=${actor?.isPlayer}`);
    // Only the actor can end their own turn — a late click from someone whose fight was just merged
    // into this one must not skip whoever's actually up.
    if (actor?.isPlayer && actor.id === charId && !encounter?.cinematic) {
      // Unused on-hit buffs (e.g. Divine Smite) expire if not spent by end of turn — advanceTurn drops them.
      if (encounter) advanceTurn(campaignId, encounter);
    }
  });
}
