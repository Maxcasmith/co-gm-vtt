import type { Ammunition, AmmoHeadKey, Item, DamageContext, Weapon, WeaponMastery, Spell, RollModifier, CreatureType, Character, AbilityKey, UnarmedMode, RollModeSource, AttackPreview, AttackPreviewRequest } from 'shared';
import { maskedType, spellTypeOf } from '@/combat/runtime/magicAura.ts';
import { COVER_BONUS, CREATURE_SIZES, isMagicWeapon, weaponPlus, requiresConcentration, concentrationSecsAt, WEREWOLF_CLAWS_ID, critThreshold, overwhelmingStrike, empoweredStrikeType, hasFeature, hasFightingStyle, speedFt, wandCoreAttackLines, effectiveWeaponProfs, spellcastingAbilityFor, isAmmunition, isWeapon, isMonkWeapon, statMod, resolveForcedMovement, actionCostFromCastingTime, hasOriginFeat, closedDoorCells, monkMartialArtsActive, monkLevel, martialArtsDie, isPactWeapon, weaponDamageType, grappleAttackSources, IMBUED_PREFIX, IMBUED_REUSABLE, IMBUED_PLUS_MOD, WEAPON_TYPE_PICK, activeMastery, offhandAttackFor, unarmedStrikeFor, liveCoating, AMMO_HEADS, SHIELD_BASH_ID, shieldBashFor, offHandAsWielded, effectiveArmorTraining } from 'shared';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { landCoating } from '@/combat/runtime/potions.ts';
import { resolveAmmoHead } from '@/combat/runtime/ammoHeads.ts';
import { getCharacter, updateCharacter, getConfig, getHouseRules } from '../storage.ts';
import { getFeatureProvider, hasFeatureProvider } from '../providers/index.ts';
import { generateCombatFlavour, postFlavourInOrder } from '../session-processor/imagePrompts.ts';
import { Participant } from '../domain/encounter.ts';
import { logError } from '../logger.ts';
import { io, fightOf, toFight, positionsOf, dungeonOf, playerSocketIds, pendingWeaponBonuses, getStateEngine, STAT_FULL, toDungeonOf } from '../state.ts';
import { registerSpellHooks } from '../combat/stateEngine/registerSpellHooks.ts';
import { attackRollMods, averageAttackDice } from '../combat/stateEngine/hooks/RollModifierHook.ts';
import type { AcModifierHook } from '../combat/stateEngine/hooks/AcModifierHook.ts';
import type { Creature } from '../domain/creature.ts';
import { spellSaveDc } from '../combat/stateEngine/hooks/DcModifierHook.ts';
import type { WeaponAttackOverrideHook } from '../combat/stateEngine/hooks/WeaponAttackOverrideHook.ts';
import { rollD20, adv, dis, keptDie, withModifiers, reconcile, sumModifiers, rollDice, rollDiceRerollLow, rollDiceFloorLow, fmtMod, rollApplicableDamage, resolveHit, maxDiceValue, rollCritDamage, exhaustionLine } from '../combat/dice.ts';
import { conditionModeSources, recklessModeSources, targetModeSources } from '../combat/conditions/rollModeFor.ts';
import { applyDamageToCreature, applyDamageToPlayer, bladeWardPenalty, endHostilityCharms } from '../combat/runtime/damage.ts';
import { findPart, partStruck } from '../combat/bodyParts.ts';
import { finaleTells } from '../combat/finishHim.ts';
import { isLineObscured, windWallBlocks } from '../combat/runtime/hazards.ts';
import { trySpendSpellCast, offerLuckAttackReroll, combatProwess, strokeOfLuckAttack } from '../combat/runtime/resources.ts';
import { emitResources } from '../combat/runtime/shared.ts';
import { applyCondition, breakSanctuaryOn, actedOffensively, charmerIds } from '../combat/runtime/statusEffects.ts';
import { breakConcentration, linkConcentrationCondition, linkConcentrationTarget, startConcentrating } from '@/combat/runtime/concentration.ts';
import { rollSavingThrow, effectConditions, emitCombatRoll } from '../combat/runtime/rolls.ts';
import { coverFrom } from '../combat/runtime/cover.ts';
import { hookAttackModeSources } from '../combat/stateEngine/attackModeSources.ts';
import { takenCells } from '../combat/runtime/movement.ts';
import { endTethersOnCasterTargets } from '../combat/runtime/tether.ts';
import { resolveUnarmedSpecial, tryPunchAndGrab } from '../combat/runtime/grapple.ts';
import { postChat } from '../partyGroups.ts';
import { attackRollStages } from '../combat/runtime/rollPipeline.ts';
import { feetApart, heightApart, withinFt } from '../combat/runtime/proximity.ts';
import { critsFromClose } from '../combat/conditions/restrictions.ts';
import { openHandTechnique, quiveringPalmSet, stunningStrike } from '@/combat/stateEngine/monkTechniques.ts';
import { hordeBreaker as offerHordeBreaker } from '@/combat/runtime/huntersPrey.ts';
import { sacredDamageType, sacredWeaponLine } from '@/combat/stateEngine/hooks/SacredWeaponHook.ts';
import { brutalBlowLands, brutalStrikeAsk } from '@/combat/stateEngine/brutalStrike.ts';
import { studiedAttacks, tacticalMaster } from '@/combat/stateEngine/tacticalMaster.ts';
import { isVanished } from '@/combat/runtime/vanish.ts';
import { pushFrom, cellsOfId, hasHostileWithinMeleeRange, hasHelpfulAllyWithinMeleeRange, resolveSplashAoE, isRangedWeapon, pendingBonusFor, trySpendAction, trySpendAttack, pickChainTarget, targetBeyondAttackerVisionInDarkness } from './combatHelpers.ts';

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
  // Shield Bash: proficient with Shield training, not a weapon category.
  const isProficient = weapon.id === SHIELD_BASH_ID ? effectiveArmorTraining(char).includes('shield')
    : pact || !!imbuedBy || weapon.properties?.some(p => classWeaponProfs.includes(p as 'simple' | 'martial'));
  const lines: RollModifier[] = [
    { label: castSource ? `${statName} (${castSource})` : statName, value: statBonus },
    ...(isProficient ? [{ label: 'Proficiency', value: charProf }] : []),
    ...(weapon.attackBonus ? [{ label: `${weapon.name} (Legend)`, value: weapon.attackBonus }] : []),
    ...(weapon.spellBonus ? [{ label: weapon.spellBonus.source, value: weapon.spellBonus.bonus }] : []),
    // Archery Fighting Style: +2 to attack rolls with ranged weapons.
    ...(hasFightingStyle(char, 'Archery') && !isMelee && !imbuedBy ? [{ label: 'Archery', value: 2 }] : []),
    ...sacredWeaponLine(getStateEngine(cid), char, weapon.id),
  ];
  return { weaponOverride, isMelee, monkActive, hasOffhandWeapon, imbuedBy, statBonus, statName, ability, charProf, lines };
}

type GridPos = { gx: number; gy: number } | undefined;
/** Feet between attacker and target for the roll's modes (Long range, a hostile nearby): height included when both are in the fight. */
const feetApartFor = (cid: string, aId: string, bId: string, a: GridPos, b: GridPos) =>
  feetApart(cid, aId, bId) ?? (a && b ? Math.max(Math.abs(b.gx - a.gx), Math.abs(b.gy - a.gy)) * 5 : undefined);

/** Every Advantage/Disadvantage on a player's weapon attack. rollD20 cancels the two sides itself, so these are only the raw sources. */
function weaponModeSources(cid: string, char: Character, attackerId: string, attackerName: string, targetId: string, creature: Creature, weapon: Weapon, ability: AbilityKey, attackerPos: GridPos, targetPos: GridPos): RollModeSource[] {
  const isMelee = weapon.range <= 10;
  const inExtendedRange = !!(weapon.extendedRange && attackerPos && targetPos && (feetApartFor(cid, attackerId, targetId, attackerPos, targetPos) ?? 0) > weapon.range);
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
    ...conditionModeSources(char, 'attack', ability), ...targetModeSources(creature, fightOf(cid, attackerId)?.findParticipant(targetId), feetApartFor(cid, attackerId, targetId, attackerPos, targetPos)),
    ...(inExtendedRange ? [dis('Long range')] : []), ...(obscured ? [dis('Obscured')] : []), ...(rangedThreatened ? [dis('Hostile within 5 ft')] : []),
    ...(inDarkness ? [dis("Can't see target")] : []), ...hookAttackModeSources(getStateEngine(cid), attackerId, targetId, 'weapon'),
    ...recklessModeSources(fightOf(cid, attackerId)?.findParticipant(attackerId), ability),
    ...grappleAttackSources({ ...char, id: attackerId }, { id: targetId, conditions: creature.conditions }),
  ];
}

/** Every Advantage/Disadvantage on a player's spell attack. */
export function spellModeSources(cid: string, char: Character, casterId: string, casterName: string, targetId: string, creature: Creature, casterPos: GridPos, targetPos: GridPos): RollModeSource[] {
  const obscured = !!(casterPos && targetPos && isLineObscured(cid, casterName, casterPos.gx, casterPos.gy, targetPos.gx, targetPos.gy));
  return [
    ...conditionModeSources(char, 'attack'), ...targetModeSources(creature, fightOf(cid, casterId)?.findParticipant(targetId), feetApartFor(cid, casterId, targetId, casterPos, targetPos)),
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
  const from = positionsOf(cid, attackerName)[attackerName];
  if (from) pushFrom(cid, attackerName, from, targetId, ft);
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
      await applyCondition(cid, targetId, 'Prone', attackerId);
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
  await applyDamageToCreature(cid, targetId, dealt, { sourceId: attackerId, damageType: ctx.damageType, via: { weaponId: weapon.id } });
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
    sources = [...weaponModeSources(cid, char, attackerId, attackerName, p.targetId, creature, p.weapon, hit.ability, from, to)];
  } else {
    if (p.spell.combat?.resolution !== 'attack') return;
    const ability = spellcastingAbilityFor(char, p.spell.name);
    fixed = [{ label: ability, value: statMod(char.stats[ability]) }, { label: 'Proficiency', value: char.proficiencyBonus ?? 2 }, ...wandCoreAttackLines(char, p.spell.school)];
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
  { attackerId, attackerName, targetId, weapon, bonusSpell, bonusSpellDamageType, bonusSpellSlotLevel, isOffhand, actionType, unarmedMode, targetPart, flurry, ammoId }: {
    attackerId: string; attackerName: string; targetId: string; weapon: Weapon; bonusSpell?: Spell; bonusSpellDamageType?: string; bonusSpellSlotLevel?: number; isOffhand?: boolean; actionType?: 'action' | 'bonusAction'; unarmedMode?: UnarmedMode;
    /** The ammunition stack to fire (a special head, fired from the inventory). Unset, the first plain stack that fits. */
    ammoId?: string | undefined;
    /** One of Flurry of Blows' two Unarmed Strikes — paid for by the Focus Point, not another Bonus Action (Participant.flurryLeft). */
    flurry?: boolean | undefined;
    /** A targeted attack's body part (combat/bodyParts.ts): harder to hit by the part's AC modifier, and the damage runs it down too. */
    targetPart?: string | undefined;
  },
  /**
   * Server-only, never from the socket. cleave: the free swing Cleave makes off a hit — no action spent, no positive
   * ability modifier to its damage. autoCleave: an AI-run hero's Cleave swings at once rather than waiting on the HUD.
   * hordeBreaker: Horde Breaker's extra attack — no action spent, damage as usual.
   */
  { cleave = false, autoCleave = false, hordeBreaker = false }: { cleave?: boolean; autoCleave?: boolean; hordeBreaker?: boolean } = {},
): Promise<{ hit: boolean } | undefined> {
      const cid = campaignId;
      const encounter = fightOf(cid, attackerId);
      if (!encounter) return;

      const char = await getCharacter(cid, attackerId);
      const creature = encounter.findCreature(targetId);
      if (!char || !creature || creature.isDead()) return;
      const mist = getStateEngine(cid).getHooksOwnedBy(attackerId, 'noAttacks')[0]; // Gaseous Form
      if (mist) { const sid = playerSocketIds.get(attackerId); if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${mist.source}: you can't attack in this form` }); return; }
      if (isVanished(cid, targetId)) { const sid = playerSocketIds.get(attackerId); if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `${creature.name} isn't here — it has vanished` }); return; }
      // Only a weapon in hand (or an Unarmed Strike) attacks, and with the server's copy of it — never the payload's stats.
      const held = weapon.id === 'unarmed-strike' ? unarmedStrikeFor(char)
        : weapon.id === SHIELD_BASH_ID ? shieldBashFor(char)
        : [char.equipment?.mainHand, char.equipment?.offHand].includes(weapon.id) ? char.inventory?.find(i => i.id === weapon.id) : undefined;
      if (!held || !isWeapon(held)) {
        const sid = playerSocketIds.get(attackerId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `You aren't holding ${weapon.name}` });
        return;
      }
      // The off hand's weapon is Cumbersome under a Free Handed shield — the main hand's own copy of a stack isn't.
      weapon = isOffhand || char.equipment?.mainHand !== held.id ? offHandAsWielded(char, held) : held;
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
      // Reach and range, height included (combat/runtime/proximity.ts feetApart): as far as the weapon's long range, which
      // is Disadvantage (weaponModeSources); past it, refused before anything is spent. No position to measure from (a
      // token not placed yet) isn't refused. A cleave's second swing was measured when it was picked (cleaveTargets).
      const apart = cleave ? undefined : feetApart(cid, attackerId, targetId);
      const weaponReach = Math.max(weapon.range, weapon.extendedRange ?? 0);
      if (apart !== undefined && apart > weaponReach) {
        const up = heightApart(cid, attackerId, targetId);
        const sid = playerSocketIds.get(attackerId);
        if (sid) io.to(sid).emit('combat:attack:blocked', { reason: up > weaponReach ? `${creature.name} is out of reach — ${up} ft up or down, and ${weapon.name} reaches ${weaponReach} ft` : `${creature.name} is out of reach — ${apart} ft away, and ${weapon.name} reaches ${weaponReach} ft` });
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
      const freeSwing = cleave || hordeBreaker; // an extra attack off another: no action of its own
      if (freeSwing && encounter.cinematic) return;
      // Light property (2024 PHB): the off-hand swing needs a Light weapon in each hand (offhandAttackFor) and comes
      // after taking the Attack action this turn. Refused before anything is spent.
      if (!freeSwing && isOffhand && actionType === 'bonusAction') {
        const reason = offhandAttackFor(char)?.weapon.id !== weapon.id ? 'Two-weapon fighting needs a Light weapon in each hand'
          : !attacker?.attackActionTaken ? 'Take the Attack action first — the off-hand attack follows it' : undefined;
        if (reason) {
          const sid = playerSocketIds.get(attackerId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason });
          return;
        }
      }
      const nick = !freeSwing && !encounter.cinematic && isOffhand && actionType === 'bonusAction' && !!attacker?.attackActionTaken && !attacker.nickUsed && nickWielded(char, weapon);
      // Flurry of Blows: an Unarmed Strike out of the two the Focus Point bought. Asked for with none left, it is refused, not charged.
      if (flurry && !freeSwing) {
        const sid = playerSocketIds.get(attackerId);
        if (weapon.id !== 'unarmed-strike') { if (sid) io.to(sid).emit('combat:attack:blocked', { reason: 'Flurry of Blows is Unarmed Strikes' }); return; }
        if (!attacker || attacker.flurryLeft <= 0) { if (sid) io.to(sid).emit('combat:attack:blocked', { reason: 'No Flurry of Blows strikes left' }); return; }
        attacker.flurryLeft--;
        emitResources(cid, attacker);
      } else if (nick && attacker) { attacker.nickUsed = true; emitResources(cid, attacker); }
      else if (!freeSwing) {
        // Booming Blade is the Magic action, not Attack: it spends a whole action and makes no Extra Attack.
        const castsWithAction = !!bonusSpell && actionCostFromCastingTime(bonusSpell.castingTime) === 'action';
        const spent = actionType === 'bonusAction' ? trySpendAction(cid, attackerId, 'bonusAction')
          : castsWithAction ? trySpendAction(cid, attackerId, 'action')
          : trySpendAttack(cid, char, weapon.id);
        if (!spent) return;
      }
      // Booming Blade / Green-Flame Blade are cast with an Action and the attack IS that action; a
      // smite is a Bonus Action spell, so it adds one on top.
      if (bonusSpell && actionCostFromCastingTime(bonusSpell.castingTime) === 'bonusAction' && !trySpendAction(cid, attackerId, 'bonusAction')) return;

      // A poison on what strikes (rules/poisonCoating.ts): the ammunition fired — coated stacks sit first, so they go
      // first — or the weapon itself. It lands on a hit (landCoating, below).
      const nowSecs = await getWorldTimeSecs(cid);
      let coating = weapon.ammoSlug ? undefined : liveCoating(char.inventory?.find(i => i.id === weapon.id), nowSecs);
      const coatedWeaponId = coating ? weapon.id : undefined;
      let head: AmmoHeadKey | undefined; // the special ammunition fired, resolved where it lands (ammoHeads.ts)
      if (weapon.ammoSlug) {
        // A special head only flies when picked (ammoId) — never as the default, an AI-run hero's shot included.
        const fits = (i: Item): i is Ammunition => isAmmunition(i) && i.usableBySlug === weapon.ammoSlug && i.quantity > 0;
        const picked = ammoId ? char.inventory?.find(i => i.id === ammoId) : undefined;
        const ammo = picked && fits(picked) ? picked : char.inventory?.filter(fits).find(i => !i.head);
        if (!ammo) {
          const sid = playerSocketIds.get(attackerId);
          if (sid) io.to(sid).emit('combat:attack:blocked', { reason: 'No arrows left' });
          return;
        }
        coating = liveCoating(ammo, nowSecs);
        head = ammo.head;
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
      // Shield Bash pushes on every hit — the shield's own, not a Weapon Mastery pick.
      const mastery = weapon.id === SHIELD_BASH_ID ? 'Push' : activeMastery(char, weapon);
      let cleaveTo: string | undefined;
      // Bless/Bane — rerolled fresh against every attack, not fixed at cast time (see RollModifierHook).
      // Bardic Inspiration's single die is unregistered the moment it's summed in (consumeOnUse).
      const toHitLines: RollModifier[] = [
        ...lines,
        ...attackRollMods(getStateEngine(cid), attackerId),
        ...bladeWardPenalty(cid, targetId, attackerId),
        ...exhaustionLine(char),
      ];
      const attackBonus = sumModifiers(toHitLines);

      const positions = positionsOf(cid, attackerName);
      const attackerPos = positions[attackerName];
      const targetPos = positions[targetId];
      const engine = getStateEngine(cid);
      // Brutal Strike (Barbarian 9): asked before the roll — taken, this attack roll has no Advantage.
      const brutal = await brutalStrikeAsk(cid, encounter, char, attacker, ability, creature.name);
      if (encounter.ended) return;
      let breakdown = withModifiers(rollD20([
        ...weaponModeSources(cid, char, attackerId, attackerName, targetId, creature, weapon, ability, attackerPos, targetPos).filter(s => !(brutal && s.sign > 0)),
      ], char), toHitLines);
      let roll = keptDie(breakdown);
      if (attacker) attacker.attackRolledThisTurn = true;
      await actedOffensively(cid, attackerId); // the swing keeps the Hide's Invisible Advantage; the Hide ends once it is rolled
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
      await attackRollStages(cid, atkCtx); // the generic roll stages, after the attack's own
      if (isRangedWeapon(weapon) && attackerPos && targetPos && windWallBlocks(cid, attackerName, attackerPos.gx, attackerPos.gy, targetPos.gx, targetPos.gy)) atkCtx.negatedBy ??= 'Wind Wall';

      // Re-derived from the context rather than the pre-hook locals — see CONTEXT MUTATION in
      // shared/types/combat-hooks.ts.
      let total = atkCtx.total = atkCtx.d20 + atkCtx.attackBonus;
      // Improved Critical (Champion): weapon and Unarmed Strike attack rolls crit on a 19 too.
      const critOn = critThreshold(char);
      let hit = atkCtx.hit = resolveHit(atkCtx.d20, atkCtx.attackBonus, atkCtx.ac, critOn) && !atkCtx.negatedBy; // Mirror Image
      let isCrit = atkCtx.d20 >= critOn;
      breakdown = reconcile(breakdown, atkCtx.d20, atkCtx.attackBonus);

      // Origin feat Lucky, retroactive: the miss is known now — offer a Luck Point spend to
      // reroll before damage/narration commit to it (replaces the old pre-roll HUD toggle).
      if (!hit) {
        const rerolled = await offerLuckAttackReroll(cid, attackerId, attackerName, weapon.name, creature.name, atkCtx.total, atkCtx.ac);
        if (rerolled !== null && !encounter.ended) {
          roll = atkCtx.d20 = rerolled;
          breakdown = reconcile(breakdown, rerolled, atkCtx.attackBonus);
          total = atkCtx.total = rerolled + atkCtx.attackBonus;
          hit = atkCtx.hit = resolveHit(rerolled, atkCtx.attackBonus, atkCtx.ac, critOn) && !atkCtx.negatedBy;
          isCrit = rerolled >= critOn;
        }
      }
      // Rogue 20 Stroke of Luck: the miss's d20 becomes a 20 — a Critical Hit.
      if (!hit && !encounter.ended && await strokeOfLuckAttack(cid, attackerId, attackerName, weapon.name, creature.name, atkCtx.total, atkCtx.ac)) {
        roll = atkCtx.d20 = 20;
        breakdown = reconcile(breakdown, 20, atkCtx.attackBonus);
        total = atkCtx.total = 20 + atkCtx.attackBonus;
        hit = atkCtx.hit = true;
        isCrit = true;
      }
      // Epic Boon of Combat Prowess: a miss can be a hit instead (once until the start of their next turn).
      if (!hit && !encounter.ended && await combatProwess(cid, attackerId, attackerName, weapon.name, creature.name, atkCtx.total, atkCtx.ac)) hit = atkCtx.hit = true;
      // Paralyzed, Unconscious: a hit from within 5 ft is a Critical Hit.
      if (hit && critsFromClose(creature.conditions, feetApart(cid, attackerId, targetId))) isCrit = true;
      // An untargeted hit still lands somewhere: a random part takes the damage alongside the body, and the prose names it.
      const struck = hit ? partStruck(creature.parts, part) : part;
      const wasBroken = struck?.broken ?? false; // so the flavour line can tell a hit that breaks it from one that doesn't

      let damage: number | undefined;
      let damageRoll: number | undefined;
      let damageStatBonus: number | undefined;
      let critRolls: number[] | undefined;
      let resistances: DamageContext['resistances'];
      let bonus: { spellName: string; damageType: string | undefined; total: number } | undefined;
      let dealtType: string | undefined; // what the hit really dealt, after hooks (Sacred Weapon's Radiant)
      if (hit) {
        // Martial Arts Die: rolled in place of the weapon's own damage on Unarmed Strikes/Monk
        // weapons while active — takes priority over the weapon's own die, but a spell effect
        // (Shillelagh via weaponOverride) still wins over both.
        const damageFormula = weaponOverride?.damageDie
          ?? (monkActive && isMonkWeapon(weapon) ? martialArtsDie(monkLevel(char)) : weapon.damage);
        // Great Weapon Fighting (2024): a 1 or 2 on a damage die is a 3 — a Two-Handed weapon, or a Versatile one held in both hands (nothing in the off hand).
        const usesGwf = isMelee && hasFightingStyle(char, 'Great Weapon Fighting') &&
          (weapon.twoHanded || (!!weapon.properties?.includes('versatile') && !char.equipment?.offHand));
        // Tavern Brawler: the unarmed strike's damage die can be rerolled once if it comes up 1.
        const usesTavernBrawlerReroll = weapon.id === 'unarmed-strike' && hasOriginFeat(char, 'Tavern Brawler');
        const rollDamageDie = (f: string) => usesGwf ? rollDiceFloorLow(f)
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
        const offhandStatBonus = !isOffhand || hasFightingStyle(char, 'Two-Weapon Fighting') || weapon.id === WEREWOLF_CLAWS_ID; // Cursed Blood's claws add it either hand
        // A spell-imbued weapon adds the casting modifier to damage only if the spell says so (Magic Stone yes, Produce Flame no).
        // A magic weapon's +N (2024 PHB) adds to its damage as well as the attack roll — folded into the flat bonus.
        // Cleave's extra swing adds the ability modifier only when it's negative.
        const cleaveDropsMod = cleave && statBonus > 0;
        damageStatBonus = (offhandStatBonus && !cleaveDropsMod && (!imbuedBy || weapon.properties.includes(IMBUED_PLUS_MOD)) ? statBonus : 0) + weaponPlus(weapon);
        damage = damageRoll + damageStatBonus;
        if (brutal) damage += rollDice(`${brutal.length * (isCrit ? 2 : 1)}d10`); // 2d10 with two blows (Barbarian 17); a Critical Hit doubles the dice
        if (atkCtx.d20 === 20) damage += overwhelmingStrike(char); // Boon of Irresistible Offense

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
            } else if (requiresConcentration(bonusSpell)) {
              // A concentration smite cast on the hit (Shining Smite): held from now; its hooks link to it below.
              await breakConcentration(cid, attackerId);
              await startConcentrating(cid, attackerId, bonusSpell.name, [], [], encounter.currentRound?.number, concentrationSecsAt(bonusSpell, bonusSlot));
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
            // Smite of Protection (Devotion 15): the aura's Half Cover is up until the start of the paladin's next turn — the
            // aura itself is gated on the feature (AURA_DEFS), so the marker does nothing for anyone else.
            if (pending.spellName === 'Divine Smite') {
              await registerSpellHooks(getStateEngine(cid), [{ type: 'castMarker', duration: { until: 'startOfOwnerTurn' } }], 'Smite of Protection', {
                ownerId: attackerId, casterId: attackerId, casterLevel: char.level ?? 1, slotLevel: pending.slotLevel, currentRound: encounter.currentRound?.number ?? 1,
              });
            }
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
              dc = spellSaveDc(getStateEngine(cid), char, pending.spellName);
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
            const rolled = rollApplicableDamage(ungatedDamage, maskedType(cid, targetId, creature.creatureType), pending.casterLevel, pending.slotLevel);
            let bonusTotal = (rolled?.total ?? 0) + critExtra(rolled, () => rollApplicableDamage(ungatedDamage, maskedType(cid, targetId, creature.creatureType), pending.casterLevel, pending.slotLevel));
            let bonusType = rolled?.damageType;
            if (gatedDamage.length && (!pending.save || !saved || pending.save.halfOnSave)) {
              const gatedRolled = rollApplicableDamage(gatedDamage, maskedType(cid, targetId, creature.creatureType), pending.casterLevel, pending.slotLevel);
              if (gatedRolled) {
                const gatedTotal = gatedRolled.total + critExtra(gatedRolled, () => rollApplicableDamage(gatedDamage, maskedType(cid, targetId, creature.creatureType), pending.casterLevel, pending.slotLevel));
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
                const splashType: CreatureType = spellTypeOf(cid, splashParticipant);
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
                    await applyCondition(cid, targetId, e.condition, attackerId);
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
              const dc = spellSaveDc(engine, char, pending.spellName);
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
        const shrugs = (t: string) => [...creature.damageResistances, ...creature.damageImmunities].some(r => r.toLowerCase() === t.toLowerCase());
        const dmgCtx = await engine.trigger('beforeDamage', {
          sourceId: attackerId, targetId, targetName: creature.name,
          amount: damage, damageType: weaponOverride?.damageType ?? bonusWeaponDamageType
            ?? sacredDamageType(engine, char, weapon.id, weaponDamageType(char, weapon), shrugs)
            ?? empoweredStrikeType(char, weapon.id, weaponDamageType(char, weapon), shrugs)
            ?? weaponDamageType(char, weapon), sourceName: weapon.name,
          weaponId: weapon.id, isMelee, weaponTwoHanded: weapon.twoHanded, hasOffhandWeapon, fromAttackRoll: true,
          nonmagical: !isMagicWeapon(weapon), silvered: !!weapon.silvered,
          attackRollMode: breakdown.mode, attackAbility: ability,
          crit: isCrit ? (houseRules.perkinsCrit ? 'perkins' : 'rolled') : undefined,
          isFinesseOrRangedWeapon: weapon.isFinesse || !isMelee,
          allyAdjacentToTargetNotIncapacitated: helpfulAllyNearTarget,
        });
        damage = Math.max(0, dmgCtx.amount);
        resistances = dmgCtx.resistances;
        dealtType = dmgCtx.damageType;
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
        const headshot = await applyDamageToCreature(cid, targetId, damage, { sourceId: attackerId, isCrit, damageType: dmgCtx.damageType, part: struck?.name, via: { weaponId: weapon.id } });
        if (headshot) {
          damage += headshot;
          bonus = bonus
            ? { spellName: `${bonus.spellName} + Headshot`, damageType: bonus.damageType, total: bonus.total + headshot }
            : { spellName: 'Headshot', damageType: dmgCtx.damageType, total: headshot };
        }
        await engine.trigger('afterDamage', dmgCtx);
        if (coating) await landCoating(cid, attackerId, coating, targetId, coatedWeaponId);

        // Open Hand Technique: a Flurry of Blows hit Addles, Pushes or Topples.
        if (flurry && !creature.isDead()) await openHandTechnique(cid, char, attackerName, targetId);
        // Stunning Strike (Monk 5): a Monk weapon or Unarmed Strike hit, a Focus Point, once per turn.
        if (!creature.isDead()) await stunningStrike(cid, char, attackerName, targetId, weapon);
        // Quivering Palm (Open Hand 17): an Unarmed Strike hit sets the vibrations for 4 Focus Points.
        if (!creature.isDead()) await quiveringPalmSet(cid, char, attackerName, targetId, weapon);
        // Remarkable Athlete (Champion 3): right after a Critical Hit, move up to half your Speed without provoking — extra
        // movement, on her own turn (ponytail: a crit on someone else's turn has no turn to move in yet).
        if (isCrit && attackerParticipant && encounter.currentActor?.id === attackerId && hasFeature(char, 'Remarkable Athlete')) {
          const ft = Math.floor(speedFt(char) / 10) * 5;
          attackerParticipant.freeMoveFt += ft;
          const sid = playerSocketIds.get(attackerId);
          if (sid) io.to(sid).emit('movement:granted', { ft });
        }
        // Tavern Brawler: once per turn, push the target 5 feet on an Unarmed Strike hit.
        if (weapon.id === 'unarmed-strike' && hasOriginFeat(char, 'Tavern Brawler') && !attackerParticipant?.tavernBrawlerPushUsed) {
          pushAway(cid, attackerName, targetId, 5);
          if (attackerParticipant) attackerParticipant.tavernBrawlerPushUsed = true;
        }
        // Grappler's Punch and Grab: an Unarmed Strike hit with the Attack action can also Grapple.
        if (weapon.id === 'unarmed-strike' && actionType !== 'bonusAction') await tryPunchAndGrab(cid, char, attackerParticipant, targetId);
        if (brutal && !creature.isDead()) for (const blow of brutal) await brutalBlowLands(cid, char, targetId, blow, ft => pushAway(cid, attackerName, targetId, ft), encounter.currentRound?.number ?? 1);
        // Tactical Master (Fighter 9): the hit's Mastery may be Push, Sap or Slow instead.
        const hitMastery = mastery && !autoCleave ? await tacticalMaster(cid, char, mastery, creature.name) : mastery;
        if (hitMastery) cleaveTo = await masteryOnHit(cid, { char, attackerId, attackerName, targetId, creature, weapon, mastery: hitMastery, statBonus, charProf, damage, isMelee, cleave, autoCleave });
      } else {
        if (mastery === 'Graze' && statBonus > 0) await graze(cid, char, attackerId, targetId, creature.name, weapon, statBonus);
        await studiedAttacks(cid, char, targetId, creature.name, encounter.currentRound?.number ?? 1); // Fighter 13
      }

      // A special head: its burst goes off where the shot lands, hit or miss; its extra damage only on the hit.
      if (head) {
        const extra = await resolveAmmoHead(cid, { attackerId, attackerName, targetId, head, sourceName: AMMO_HEADS[head].label, hit, isCrit });
        if (extra) {
          damage = (damage ?? 0) + extra.total;
          const label = `${AMMO_HEADS[head].label} head`;
          bonus = bonus ? { spellName: `${bonus.spellName} + ${label}`, damageType: bonus.damageType, total: bonus.total + extra.total } : { spellName: label, damageType: extra.damageType, total: extra.total };
        }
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
        damageType: dealtType ?? weaponOverride?.damageType ?? bonusWeaponDamageType ?? weaponDamageType(char, weapon),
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

      void postFlavourInOrder(cid, (async () => {
        const config = await getConfig();
        if (!hasFeatureProvider(config, 'combatNarration') || finaleTells(encounter, atkResult)) return null;
        return generateCombatFlavour(atkResult, getFeatureProvider(config, 'combatNarration'));
      })(), text => postChat(cid, { text, senderName: 'Combat', timestamp: Date.now() }, [attackerId])); // per-hit flavour stays unvoiced — only the aftermath is narrated
      if (cleaveTo && !encounter.ended) await resolvePlayerAttack(cid, { attackerId, attackerName, targetId: cleaveTo, weapon, actionType: 'action' }, { cleave: true });
      // Horde Breaker (Hunter's Prey): one more attack with this weapon at a creature beside the first, hit or miss.
      if (!freeSwing && !encounter.ended) await offerHordeBreaker(cid, char, attackerName, targetId, weapon, next => resolvePlayerAttack(cid, { attackerId, attackerName, targetId: next, weapon, actionType: 'action' }, { hordeBreaker: true }));
      return { hit };
}
