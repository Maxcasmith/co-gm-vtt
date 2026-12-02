import type { AbilityDef, Character, Condition, EffectSpec, Dungeon, HookSpec } from 'shared';
import { abilityChoices, bardicDie, hasFeature, classLevel, slotForUseBlocker, isWeapon, speedFt, abilityUsesLeft, fontOfMagicLevel, SLOT_CREATION_COST, spendSpellSlot, resourceMax, resolveSpellDamageDice, ABILITY_DEFS, RESOURCE_DEFS, trySpendResource, trySpendResourceAmount, resourceCurrent, ownsAbility, statMod, paysWhenEmpty, spellListAllows, martialArtsDie, monkLevel, curableConditions, belowHalfHp } from 'shared';
import { findSpell } from '@/routes/spells.ts';
import { randomUUID } from 'crypto';
import { getCharacter, updateCharacter } from '../storage.ts';
import { io, campaignRoom, fightOf, toFight, playerSocketIds, connected, getStateEngine } from '../state.ts';
import { registerSpellHooks } from '../combat/stateEngine/registerSpellHooks.ts';
import { rollDice, rollApplicableHeal } from '../combat/dice.ts';
import { applyHealingToPlayer, applyHealingToCreature, grantTempHpToPlayer } from '../combat/runtime/damage.ts';
import { applyCondition, clearCondition, hideSelf, mindlessRageStart } from '../combat/runtime/statusEffects.ts';
import { getWorldTimeSecs } from '../combat/runtime/environment.ts';
import { postChat } from '../partyGroups.ts';
import { dashFtFor, trySpendAction, trySpendAttack } from './combatHelpers.ts';
import { quiveringPalmEnd, quiveringPalmTarget } from '@/combat/stateEngine/monkTechniques.ts';
import { releaseGrapple } from '@/combat/runtime/grapple.ts';
import { inShadow } from '@/combat/runtime/nightSpirit.ts';
import { emitResources } from '../combat/runtime/shared.ts';
import { applyWildShape } from '../combat/runtime/wildShape.ts';
import { enterWerewolf, leaveWerewolf } from '../combat/runtime/werewolf.ts';
import { resolvePlayerAttack } from './combatAttack.ts';
import { resolvePlayerSpellAttack } from './combatSpellAttack.ts';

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
  { casterId, abilityKey, targetId, chosenItem, chosenAmount, cureCondition }: { casterId: string; abilityKey: string; targetId?: string | undefined; chosenItem?: string | undefined; chosenAmount?: number | undefined; cureCondition?: Condition | undefined },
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

  // Wild Shape's form: the one picked, else the first known (an AI tactic names none) — never one the druid doesn't know.
  const choices = abilityChoices(char, ability);
  const form = ability.formChoice ? (chosenItem && choices?.includes(chosenItem) ? chosenItem : chosenItem ? undefined : choices?.[0]) : undefined;
  // Sacred Weapon: the Melee weapon in the main hand.
  const held = char.inventory?.find(i => i.id === char.equipment?.mainHand);
  const heldMelee = held && isWeapon(held) && held.range <= 10 ? held : undefined;
  // Every gate is checked before anything (action, pool) is spent.
  const refusal = encounter.cinematic && ability.actionCost === 'free' ? 'The fight is held'
    : ability.onOwnTurn && encounter.currentTurn?.participant !== casterParticipant ? `${ability.label} only on your turn`
    : ability.grantsAction && casterParticipant.actionSurgeUsed ? `${ability.label} only once on your turn`
    : ability.activeEffect && casterParticipant.activeEffects.includes(ability.activeEffect) ? `${ability.label} is already on`
    : ability.firstAttackOnly && casterParticipant.attackRolledThisTurn ? `${ability.label} is decided on your first attack roll of the turn`
    : ability.leavesWildShape && !char.wildShape ? 'You are not in Wild Shape'
    : ability.werewolf === 'enter' && (char.werewolf || char.wildShape) ? (char.werewolf ? 'You are already in werewolf form' : 'Not while in Wild Shape')
    : ability.werewolf === 'leave' && !char.werewolf ? 'You are not in werewolf form'
    : ability.werewolf === 'leave' && char.werewolf?.forced ? 'The curse has you — heal to half your Hit Points to come back'
    : ability.werewolf === 'enter' && belowHalfHp(casterParticipant.currentHp, casterParticipant.maxHp) ? 'Below half your Hit Points the curse decides'
    : ability.formChoice && !form ? 'Pick a Beast form you know'
    : ability.wildShapeToSlot && !(chosenItem && choices?.includes(chosenItem)) ? 'Pick a slot level your Wild Shape uses cover'
    : ability.fontOfMagic && !(chosenItem && choices?.includes(chosenItem)) ? (ability.fontOfMagic === 'toPoints' ? 'Pick a spell slot you have left' : 'Pick a slot level you have the Sorcery Points for')
    : ability.slotForUse && !(chosenItem && choices?.includes(chosenItem)) ? (slotForUseBlocker(char, ability.slotForUse) ?? 'Pick a spell slot you have left')
    : ability.useForSlot && resourceCurrent(char, ability.useForSlot) <= 0 ? `No ${RESOURCE_DEFS[ability.useForSlot]?.label ?? ability.useForSlot} uses left`
    : ability.useForSlot && (char.spellSlotsUsed?.[0] ?? 0) <= 0 ? 'No level 1 spell slot expended to regain'
    : ability.notAfterMoving && casterParticipant.movedThisTurn ? `${ability.label} only before you move this turn`
    : ability.imbuesHeldWeapon && !heldMelee ? `${ability.label} needs a Melee weapon in your hand`
    : ability.imbuesHeldWeapon && !casterParticipant.attackActionTaken && casterParticipant.actionsRemaining <= 0 ? `${ability.label} comes with the Attack action`
    : ability.spellListChoice && resourceCurrent(char, ability.spellListChoice.pool) <= 0 ? `No uses of ${ability.label} left`
    : ability.spellListChoice && !spellListPick(ability.spellListChoice, chosenItem, char) ? `Pick a ${ability.spellListChoice.class} spell of level ${ability.spellListChoice.maxLevel} or lower`
    : abilityKey === 'quiveringPalm' && !quiveringPalmTarget(cid, casterParticipant) ? 'No creature carries your Quivering Palm'
    : ability.mergesWithShadows && !inShadow(cid, casterId) ? `${ability.label} only in Dim Light or Darkness`
    : abilityUsesLeft(char, ability) <= 0 ? `No uses of ${ability.label} left` // before the action: an empty pool costs nothing
    : undefined;
  if (refusal) {
    const sid = playerSocketIds.get(casterId);
    if (sid) io.to(sid).emit('combat:attack:blocked', { reason: refusal });
    return;
  }
  // Fleet Step (Open Hand 11): Step of the Wind right after another Bonus Action costs none. It never arms itself.
  const fleet = ability.fleetStep && casterParticipant.fleetStepReady;
  if (ability.oneAttack ? !trySpendAttack(cid, char, 'unarmed-strike') : ability.actionCost !== 'free' && !fleet && !trySpendAction(cid, casterId, ability.actionCost)) return;
  if (abilityKey === 'quiveringPalm') { await quiveringPalmEnd(cid, char, casterParticipant); return; }
  if (ability.fleetStep) { casterParticipant.fleetStepReady = false; emitResources(cid, casterParticipant); }

  if (ability.spellListChoice) { await pickDivineIntervention(cid, char, chosenItem!); return; } // the gate checked the pick

  // Lay on Hands spends a chosen amount out of an HP pool rather than one fixed "use" —
  // trySpendResourceAmount is the variable-amount counterpart to trySpendResource. The cure
  // option spends a flat cureCost instead of an arbitrary heal amount (see AbilityDef.cureCost).
  // The condition named must be one this character's cure can lift (curableConditions — Restoring Touch adds six).
  const isCure = !!cureCondition && ability.cureCost !== undefined && curableConditions(char).includes(cureCondition);
  const resourceKey = ability.resourceKey;
  const pool = ability.amountChoice && resourceKey ? resourceCurrent(char, resourceKey) : 0;
  const spentAmount = ability.amountChoice
    ? (isCure ? ability.cureCost! : Math.max(1, Math.min(chosenAmount ?? pool, pool))) // isCure implies a cureCost
    : 1;
  if (resourceKey) {
    const nextResourceUses = ability.amountChoice
      ? (pool > 0 ? trySpendResourceAmount(char, resourceKey, spentAmount) : undefined)
      : ability.paidWhenEmpty && paysWhenEmpty(char, ability) ? trySpendResourceAmount(char, ability.paidWhenEmpty.resource, ability.paidWhenEmpty.amount)
      : ability.resourceAmount ? trySpendResourceAmount(char, resourceKey, ability.resourceAmount)
      : trySpendResource(char, resourceKey);
    if (!nextResourceUses) {
      const sid = playerSocketIds.get(casterId);
      if (sid) io.to(sid).emit('combat:attack:blocked', { reason: `No uses of ${ability.label} left` });
      return;
    }
    await updateCharacter(cid, casterId, fresh => ({ ...fresh, resourceUses: nextResourceUses }));
    io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: casterId, resourceUses: nextResourceUses });
  }

  if (ability.grantsAction) {
    casterParticipant.actionsRemaining++;
    casterParticipant.actionSurgeUsed = true;
  }
  if (ability.activeEffect) casterParticipant.activeEffects.push(ability.activeEffect);
  if (ability.grantsCondition) await applyCondition(cid, effectId, ability.grantsCondition, casterId);
  if (ability.mergesWithShadows) { casterParticipant.shadowMerged = true; casterParticipant.shadowActed = false; }
  if (ability.endsGrappled) await releaseGrapple(cid, casterId); // Escape Artist
  if (ability.grantsDisengage) {
    casterParticipant.disengaging = true;
    if (!casterParticipant.activeEffects.includes('Disengaging')) casterParticipant.activeEffects.push('Disengaging');
  }
  if (ability.flurry) casterParticipant.flurryLeft = hasFeature(char, 'Heightened Focus') ? 3 : 2; // Monk 10: three strikes
  if (ability.hides) await hideSelf(cid, casterId);
  if (ability.fontOfMagic) await fontOfMagic(cid, char, ability.fontOfMagic, fontOfMagicLevel(chosenItem)!);
  if (ability.wildShapeToSlot) await natureMagician(cid, casterId, fontOfMagicLevel(chosenItem)!);
  if (ability.slotForUse) await slotForUse(cid, char.id, ability.slotForUse.resource, fontOfMagicLevel(chosenItem)!);
  if (ability.useForSlot) await useForSlot(cid, char.id, ability.useForSlot);
  if (form || ability.leavesWildShape) await applyWildShape(cid, casterId, form ?? null);
  if (ability.werewolf === 'enter') await enterWerewolf(cid, casterId, false);
  if (ability.werewolf === 'leave') await leaveWerewolf(cid, casterId);
  if (ability.grantsAction || ability.activeEffect || ability.grantsDisengage || ability.flurry) emitResources(cid, casterParticipant);

  // Second Wind's "1d10 + Fighter level" reuses the ability-mod dice idiom (base die +
  // a flat number added once) with the caster's level standing in for an ability modifier —
  // resolveSpellDamageDice doesn't care what the number represents, only that it's added.
  const healLevel = ability.class ? classLevel(char, ability.class) : char.level ?? 1;
  const rolledHeal = rollApplicableHeal(ability.onUse, healLevel, 0, (ability.addLevelToHeal ? healLevel : 0) + (ability.healAbility ? statMod(char.stats[ability.healAbility]) : 0));
  if (rolledHeal) {
    const healed = ability.healAbility ? Math.max(1, rolledHeal.total) : rolledHeal.total;
    if (effectParticipant.isPlayer) applyHealingToPlayer(cid, effectParticipant, effectId, healed, ability.label, casterId);
    else if (effectParticipant.creature) applyHealingToCreature(cid, effectId, healed);
  }

  // Temp HP onUse (Adrenaline Rush) — same resolve-then-grant as a tempHp spell's cast path.
  const tempHpDice = resolveSpellDamageDice(ability.onUse.find(e => e.type === 'tempHp')?.scaling, char.level ?? 1, 0);
  const tempHpMod = ability.healAbility ? statMod(char.stats[ability.healAbility]) : 0;
  if (tempHpDice && effectParticipant.isPlayer) grantTempHpToPlayer(cid, effectParticipant, Math.max(ability.healAbility ? 1 : 0, rollDice(tempHpDice) + tempHpMod));
  // Heightened Focus (Monk 10): Patient Defense with a Focus Point also gives two rolls of the Martial Arts die as Temporary Hit Points.
  if (abilityKey === 'patientDefenseFocus' && hasFeature(char, 'Heightened Focus')) {
    const die = martialArtsDie(monkLevel(char));
    grantTempHpToPlayer(cid, casterParticipant, rollDice(die) + rollDice(die));
  }

  // Tactical Shift (Fighter 5): Second Wind lets you move up to half your Speed without provoking — extra movement, like
  // Remarkable Athlete's (Participant.freeMoveFt).
  if (abilityKey === 'secondWind' && hasFeature(char, 'Tactical Shift')) {
    const ft = Math.floor(speedFt(char) / 10) * 5;
    casterParticipant.freeMoveFt += ft;
    const sid = playerSocketIds.get(casterId);
    if (sid) io.to(sid).emit('movement:granted', { ft });
  }

  // Adrenaline Rush's Dash — same movement grant the standard Dash action sends.
  if (ability.grantsDash) {
    const sid = playerSocketIds.get(casterId);
    if (sid) io.to(sid).emit('movement:granted', { ft: await dashFtFor(cid, char) });
  }

  // Lay on Hands: heal the chosen amount straight out of the pool — no dice, no scaling.
  // The cure option spends cureCost instead of healing, clearing the named condition off the target.
  if (ability.amountChoice) {
    if (isCure) {
      await clearCondition(cid, effectId, cureCondition!); // isCure checked it's set
    } else {
      const healed = ability.amountDie ? rollDice(`${spentAmount}d${ability.amountDie}`) : spentAmount; // Recover Vitality rolls the dice spent
      if (effectParticipant.isPlayer) applyHealingToPlayer(cid, effectParticipant, effectId, healed, ability.label, casterId);
      else if (effectParticipant.creature) applyHealingToCreature(cid, effectId, healed);
    }
  }

  // Self-buff or ally-buff hooks (Rage, Bardic Inspiration) — identical path a buff spell
  // (Mage Armor, Bless) already registers through; reactivating replaces rather than stacks.
  if (ability.hooks?.length) {
    const needsWorldTime = ability.hooks.some(h => h.duration.until === 'gameTime');
    await registerSpellHooks(getStateEngine(cid), abilityHooks(char, ability), ability.label, {
      // A class ability scales by its class's level (Rage Damage +4 at Barbarian 16, not character level 16).
      ownerId: effectId, casterId, casterLevel: healLevel, slotLevel: 0,
      currentRound: encounter.currentRound?.number ?? 1, heldWeaponId: ability.imbuesHeldWeapon ? heldMelee?.id : undefined,
      currentWorldTimeSecs: needsWorldTime ? await getWorldTimeSecs(cid) : undefined,
    });
  }

  // Speed 0 for the rest of the turn (Steady Aim): the movement left goes too.
  if (ability.hooks?.some(h => h.type === 'speedModifier' && h.multiplier === 0) && effectId === casterId) {
    const sid = playerSocketIds.get(casterId);
    if (sid) io.to(sid).emit('movement:granted', { ft: -(casterParticipant.movementRemainingFt ?? speedFt(char) * 4) }); // the client floors it at 0
    casterParticipant.movementRemainingFt = 0;
  }

  // Rage's damage-resistance hooks have no visible client state otherwise — drives the
  // "raging" token icon the same way combat:mark drives the marked-creature icon.
  if (abilityKey === 'rage') {
    toFight(encounter).emit('combat:raging', { targetId: effectId, targetName: effectParticipant.name, active: true });
    await mindlessRageStart(cid, char);
    // Instinctive Pounce (Barbarian 7): move up to half your Speed as part of the Rage's Bonus Action — ordinary movement.
    if (hasFeature(char, 'Instinctive Pounce')) {
      const sid = playerSocketIds.get(casterId);
      if (sid) io.to(sid).emit('movement:granted', { ft: Math.floor(speedFt(char) / 10) * 5 });
    }
  }

  // Tinker's Magic — a "pick a name from the list" ability grants that item to inventory
  // instead of running onUse/hooks (which are empty for it). See AbilityDef.itemChoices.
  const craftedItem = await craftChosenItem(cid, casterId, ability, chosenItem);

  const msg = { text: `${casterParticipant.name} uses ${ability.label}${craftedItem ? ` to craft a ${craftedItem}` : ability.amountChoice ? (isCure ? ` on ${effectParticipant.name}, curing Poisoned` : ` on ${effectParticipant.name}, restoring ${spentAmount} HP`) : ability.target === 'ally' ? ` on ${effectParticipant.name}` : ''}.`, senderName: 'System', timestamp: Date.now() };
  void postChat(cid, msg, [casterId]);
}

/** The hooks a use registers — Bardic Inspiration's die grows with Bard level (d8 at 5, d10 at 10, d12 at 15). */
export function abilityHooks(char: Character, ability: AbilityDef): HookSpec[] {
  const hooks = ability.hooks ?? [];
  return ability.key === 'bardicInspiration' ? hooks.map(h => (h.type === 'rollModifier' ? { ...h, dieSize: bardicDie(classLevel(char, 'Bard')) } : h)) : hooks;
}

/** Divine Intervention: the pick goes on the sheet; the hotbar casts it, paid from the pool (freeCastKeyForSpell). */
export async function pickDivineIntervention(cid: string, char: Character, chosen: string): Promise<void> {
  await updateCharacter(cid, char.id, c => ({ ...c, divineIntervention: chosen }));
  io.to(campaignRoom(cid)).emit('character:reward:update', { characterId: char.id });
  void postChat(cid, { text: `${char.name} calls on Divine Intervention: ${chosen}, without a slot.`, senderName: 'System', timestamp: Date.now() }, [char.id]);
}

/** Tinker's Magic: the item picked from `itemChoices` into the inventory, gone at the next Long Rest. Its name, or undefined when nothing fit. */
export async function craftChosenItem(cid: string, casterId: string, ability: AbilityDef, chosen: string | undefined): Promise<string | undefined> {
  if (!ability.itemChoices?.length || !chosen || !ability.itemChoices.includes(chosen)) return undefined;
  const item = {
    id: randomUUID(), type: 'consumable' as const, name: chosen,
    description: `Crafted with ${ability.label}. Vanishes at your next Long Rest.`,
    quantity: 1, effect: '', actionCost: 'action' as const, expiresOnLongRest: true,
  };
  await updateCharacter(cid, casterId, c => ({ ...c, inventory: [...(c.inventory ?? []), item] }));
  const sid = playerSocketIds.get(casterId);
  if (sid) io.to(sid).emit('character:inventory:add', [item]);
  return chosen;
}

/** A spell slot of `level` for one use of `resource` back (Font of Inspiration, Wild Resurgence) — checked feasible before. Re-read: the pool spend above may have just written. */
export async function slotForUse(cid: string, charId: string, resource: string, level: number): Promise<void> {
  const char = (await getCharacter(cid, charId))!;
  const slots = spendSpellSlot(char, level);
  if (!slots) return;
  const resourceUses = { ...(char.resourceUses ?? {}), [resource]: Math.min(resourceMax(char, resource), resourceCurrent(char, resource) + 1) };
  await updateCharacter(cid, charId, c => ({ ...c, ...slots, resourceUses }));
  io.to(campaignRoom(cid)).emit('combat:player:slots', { characterId: charId, ...slots });
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: charId, resourceUses });
}

/** One use of `resource` spent for an expended level 1 slot back (Wild Resurgence) — checked feasible before. */
export async function useForSlot(cid: string, charId: string, resource: string): Promise<void> {
  const char = (await getCharacter(cid, charId))!;
  const resourceUses = trySpendResource(char, resource);
  if (!resourceUses) return;
  const spellSlotsUsed = Array.from({ length: 9 }, (_, i) => char.spellSlotsUsed?.[i] ?? 0);
  spellSlotsUsed[0] = Math.max(0, spellSlotsUsed[0]! - 1);
  const slots = { spellSlotsUsed, pactSlotsUsed: char.pactSlotsUsed ?? 0 };
  await updateCharacter(cid, charId, c => ({ ...c, ...slots, resourceUses }));
  io.to(campaignRoom(cid)).emit('combat:player:slots', { characterId: charId, ...slots });
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: charId, resourceUses });
}

/** Font of Magic: a slot of `level` into that many Sorcery Points (up to the pool's max), or points into a slot of `level` (a negative spellSlotsUsed — gone at the Long Rest's reset). The pick was checked feasible before anything was spent. */
export async function fontOfMagic(cid: string, char: Character, dir: 'toPoints' | 'toSlot', level: number): Promise<void> {
  const points = resourceCurrent(char, 'sorceryPoints');
  let slots: { spellSlotsUsed: number[]; pactSlotsUsed: number } | undefined;
  let resourceUses: Record<string, number>;
  if (dir === 'toPoints') {
    slots = spendSpellSlot(char, level);
    if (!slots) return;
    resourceUses = { ...(char.resourceUses ?? {}), sorceryPoints: Math.min(resourceMax(char, 'sorceryPoints'), points + level) };
  } else {
    const cost = SLOT_CREATION_COST[level - 1]!;
    resourceUses = { ...(char.resourceUses ?? {}), sorceryPoints: points - cost };
    const used = Array.from({ length: 9 }, (_, i) => char.spellSlotsUsed?.[i] ?? 0);
    used[level - 1]! -= 1;
    slots = { spellSlotsUsed: used, pactSlotsUsed: char.pactSlotsUsed ?? 0 };
  }
  const next = slots;
  await updateCharacter(cid, char.id, c => ({ ...c, ...next, resourceUses }));
  io.to(campaignRoom(cid)).emit('combat:player:slots', { characterId: char.id, ...next });
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: char.id, resourceUses });
}

/** Archdruid's Nature Magician: half the slot's level in Wild Shape uses spent, and one slot of that level more. Its own use is
 * spent by the caller (resourceKey), so the sheet is read fresh here. */
export async function natureMagician(cid: string, charId: string, level: number): Promise<void> {
  const char = await getCharacter(cid, charId);
  const uses = level / 2;
  if (!char || resourceCurrent(char, 'wildShape') < uses) return;
  const resourceUses = trySpendResourceAmount(char, 'wildShape', uses)!;
  const used = Array.from({ length: 9 }, (_, i) => char.spellSlotsUsed?.[i] ?? 0);
  used[level - 1]! -= 1; // a slot more than the table's, like Font of Magic's
  const slots = { spellSlotsUsed: used, pactSlotsUsed: char.pactSlotsUsed ?? 0 };
  await updateCharacter(cid, charId, c => ({ ...c, ...slots, resourceUses }));
  io.to(campaignRoom(cid)).emit('combat:player:slots', { characterId: charId, ...slots });
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: charId, resourceUses });
}

/** `chosen` names a spell the list allows (Divine Intervention's pick). */
export function spellListPick(choice: NonNullable<AbilityDef['spellListChoice']>, chosen: string | undefined, char: Character): boolean {
  const spell = chosen ? findSpell(chosen) : undefined;
  return !!spell && spellListAllows(choice, spell, char);
}
