import type { Character, EffectSpec, Dungeon } from 'shared';
import { abilityChoices, isWeapon, speedFt, abilityUsesLeft, fontOfMagicLevel, SLOT_CREATION_COST, spendSpellSlot, resourceMax, resolveSpellDamageDice, ABILITY_DEFS, trySpendResource, trySpendResourceAmount, resourceCurrent, ownsAbility } from 'shared';
import { randomUUID } from 'crypto';
import { getCharacter, updateCharacter } from '../storage.ts';
import { io, campaignRoom, fightOf, toFight, playerSocketIds, connected, getStateEngine } from '../state.ts';
import { registerSpellHooks } from '../combat/stateEngine/registerSpellHooks.ts';
import { rollDice, rollApplicableHeal } from '../combat/dice.ts';
import { applyHealingToPlayer, applyHealingToCreature, grantTempHpToPlayer } from '../combat/runtime/damage.ts';
import { clearCondition, hideSelf } from '../combat/runtime/statusEffects.ts';
import { getWorldTimeSecs } from '../combat/runtime/environment.ts';
import { postChat } from '../partyGroups.ts';
import { dashFtFor, trySpendAction } from './combatHelpers.ts';
import { emitResources } from '../combat/runtime/shared.ts';
import { applyWildShape } from '../combat/runtime/wildShape.ts';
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
    : ability.formChoice && !form ? 'Pick a Beast form you know'
    : ability.fontOfMagic && !(chosenItem && choices?.includes(chosenItem)) ? (ability.fontOfMagic === 'toPoints' ? 'Pick a spell slot you have left' : 'Pick a slot level you have the Sorcery Points for')
    : ability.notAfterMoving && casterParticipant.movedThisTurn ? `${ability.label} only before you move this turn`
    : ability.imbuesHeldWeapon && !heldMelee ? `${ability.label} needs a Melee weapon in your hand`
    : ability.imbuesHeldWeapon && !casterParticipant.attackActionTaken && casterParticipant.actionsRemaining <= 0 ? `${ability.label} comes with the Attack action`
    : abilityUsesLeft(char, ability) <= 0 ? `No uses of ${ability.label} left` // before the action: an empty pool costs nothing
    : undefined;
  if (refusal) {
    const sid = playerSocketIds.get(casterId);
    if (sid) io.to(sid).emit('combat:attack:blocked', { reason: refusal });
    return;
  }
  if (ability.actionCost !== 'free' && !trySpendAction(cid, casterId, ability.actionCost)) return;

  // Lay on Hands spends a chosen amount out of an HP pool rather than one fixed "use" —
  // trySpendResourceAmount is the variable-amount counterpart to trySpendResource. The cure
  // option spends a flat cureCost instead of an arbitrary heal amount (see AbilityDef.cureCost).
  const isCure = !!cureCondition && ability.cureCost !== undefined;
  const resourceKey = ability.resourceKey;
  const pool = ability.amountChoice && resourceKey ? resourceCurrent(char, resourceKey) : 0;
  const spentAmount = ability.amountChoice
    ? (cureCondition && ability.cureCost !== undefined ? ability.cureCost : Math.max(1, Math.min(chosenAmount ?? pool, pool)))
    : 1;
  if (resourceKey) {
    const nextResourceUses = ability.amountChoice
      ? (pool > 0 ? trySpendResourceAmount(char, resourceKey, spentAmount) : undefined)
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
  if (ability.grantsDisengage) {
    casterParticipant.disengaging = true;
    if (!casterParticipant.activeEffects.includes('Disengaging')) casterParticipant.activeEffects.push('Disengaging');
  }
  if (ability.flurry) casterParticipant.flurryLeft = 2;
  if (ability.hides) await hideSelf(cid, casterId);
  if (ability.fontOfMagic) await fontOfMagic(cid, char, ability.fontOfMagic, fontOfMagicLevel(chosenItem)!);
  if (form || ability.leavesWildShape) await applyWildShape(cid, casterId, form ?? null);
  if (ability.grantsAction || ability.activeEffect || ability.grantsDisengage || ability.flurry) emitResources(cid, casterParticipant);

  // Second Wind's "1d10 + Fighter level" reuses the ability-mod dice idiom (base die +
  // a flat number added once) with the caster's level standing in for an ability modifier —
  // resolveSpellDamageDice doesn't care what the number represents, only that it's added.
  const rolledHeal = rollApplicableHeal(ability.onUse, char.level ?? 1, 0, ability.addLevelToHeal ? char.level ?? 1 : 0);
  if (rolledHeal) {
    if (effectParticipant.isPlayer) applyHealingToPlayer(cid, effectParticipant, effectId, rolledHeal.total, ability.label, casterId);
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
    } else if (effectParticipant.isPlayer) applyHealingToPlayer(cid, effectParticipant, effectId, spentAmount, ability.label, casterId);
    else if (effectParticipant.creature) applyHealingToCreature(cid, effectId, spentAmount);
  }

  // Self-buff or ally-buff hooks (Rage, Bardic Inspiration) — identical path a buff spell
  // (Mage Armor, Bless) already registers through; reactivating replaces rather than stacks.
  if (ability.hooks?.length) {
    const needsWorldTime = ability.hooks.some(h => h.duration.until === 'gameTime');
    await registerSpellHooks(getStateEngine(cid), ability.hooks, ability.label, {
      ownerId: effectId, casterId, casterLevel: char.level ?? 1, slotLevel: 0,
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

/** Font of Magic: a slot of `level` into that many Sorcery Points (up to the pool's max), or points into a slot of `level` (a negative spellSlotsUsed — gone at the Long Rest's reset). The pick was checked feasible before anything was spent. */
async function fontOfMagic(cid: string, char: Character, dir: 'toPoints' | 'toSlot', level: number): Promise<void> {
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
