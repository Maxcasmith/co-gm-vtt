import type { Character, Condition } from 'shared';
import { ABILITY_DEFS, RESOURCE_DEFS, abilityChoices, abilityUsesLeft, classLevel, curableConditions, fontOfMagicLevel, ownsAbility, paysWhenEmpty, resolveSpellDamageDice, resourceCurrent, setTempHp, slotForUseBlocker, statMod, trySpendResource, trySpendResourceAmount } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { campaignRoom, fightOf, getStateEngine, io } from '@/state.ts';
import { calcMaxHp, rollApplicableHeal, rollDice } from '@/combat/dice.ts';
import { healingBlocked } from '@/combat/runtime/damage.ts';
import { clearCondition } from '@/combat/runtime/statusEffects.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { postChat } from '@/partyGroups.ts';
import { abilityHooks, craftChosenItem, fontOfMagic, natureMagician, pickDivineIntervention, slotForUse, spellListPick, useForSlot } from './combatAbility.ts';

export interface OutOfCombatUse {
  casterId: string;
  abilityKey: string;
  /** Character id of the party member an 'ally' feature goes to (Lay on Hands, Bardic Inspiration). */
  targetId?: string | undefined;
  chosenItem?: string | undefined;
  chosenAmount?: number | undefined;
  cureCondition?: Condition | undefined;
}

/**
 * A class or species feature used from the sheet's Skills tab out of a fight (AbilityDef.outOfCombat) — the counterpart to
 * resolvePlayerAbilityUse (combatAbility.ts), which needs a fight's participants. No action economy: the pool is spent and the
 * heal, Temporary Hit Points, pool swap, crafted item, pick or hooks land on the sheet. A System line tells the table; the DM
 * isn't asked to narrate it. Returns why it was refused, before anything was spent, or undefined once it's done.
 */
export async function resolveAbilityOutOfCombat(cid: string, { casterId, abilityKey, targetId, chosenItem, chosenAmount, cureCondition }: OutOfCombatUse): Promise<string | undefined> {
  if (fightOf(cid, casterId)) return 'In a fight, use it from the combat dock';
  const ability = ABILITY_DEFS[abilityKey];
  if (!ability?.outOfCombat) return 'That can only be used in a fight';
  const char = await getCharacter(cid, casterId);
  if (!char || !ownsAbility(char, ability)) return `You don't have ${ability.label}`;
  if ((char.currentHp ?? 1) <= 0) return `${char.name} is unconscious`;

  let target: Character = char;
  if (ability.target === 'ally') {
    const picked = targetId ? await getCharacter(cid, targetId) : undefined;
    if (!picked) return `Pick who gets ${ability.label}`;
    if (picked.id === char.id && !ability.includeSelf) return `${ability.label} goes to someone else`;
    if (fightOf(cid, picked.id)) return `${picked.name} is in a fight`;
    target = picked;
  }

  const choices = abilityChoices(char, ability);
  const picked = !!chosenItem && !!choices?.includes(chosenItem);
  const isCure = !!cureCondition && ability.cureCost !== undefined && curableConditions(char).includes(cureCondition);
  const heals = ability.onUse.some(e => e.type === 'heal') || (ability.amountChoice && !isCure);
  const maxHp = calcMaxHp(target);
  // Every gate is checked before the pool is spent — the same picks the combat resolver asks for.
  const refusal = ability.fontOfMagic && !picked ? (ability.fontOfMagic === 'toPoints' ? 'Pick a spell slot you have left' : 'Pick a slot level you have the Sorcery Points for')
    : ability.wildShapeToSlot && !picked ? 'Pick a slot level your Wild Shape uses cover'
    : ability.slotForUse && !picked ? (slotForUseBlocker(char, ability.slotForUse) ?? 'Pick a spell slot you have left')
    : ability.useForSlot && resourceCurrent(char, ability.useForSlot) <= 0 ? `No ${RESOURCE_DEFS[ability.useForSlot]?.label ?? ability.useForSlot} uses left`
    : ability.useForSlot && (char.spellSlotsUsed?.[0] ?? 0) <= 0 ? 'No level 1 spell slot expended to regain'
    : ability.spellListChoice && resourceCurrent(char, ability.spellListChoice.pool) <= 0 ? `No uses of ${ability.label} left`
    : ability.spellListChoice && !spellListPick(ability.spellListChoice, chosenItem, char) ? `Pick a ${ability.spellListChoice.class} spell of level ${ability.spellListChoice.maxLevel} or lower`
    : ability.itemChoices && !(chosenItem && ability.itemChoices.includes(chosenItem)) ? 'Pick an item to craft'
    : cureCondition && !isCure ? `${ability.label} can't cure ${cureCondition}`
    : isCure && !target.conditions?.some(c => c.name === cureCondition) ? `${target.name} isn't ${cureCondition}`
    : heals && (target.deathSaves?.failures ?? 0) >= 3 ? `${target.name} is beyond healing`
    : heals && (target.currentHp ?? maxHp) >= maxHp ? `${target.name} is already at full Hit Points`
    : heals && healingBlocked(cid, target.id) ? `${target.name} can't regain Hit Points right now`
    : abilityUsesLeft(char, ability) <= 0 ? `No uses of ${ability.label} left`
    : undefined;
  if (refusal) return refusal;

  // The pool, as the combat resolver spends it: Lay on Hands an amount, Sorcery Incarnate's alternative, or one use.
  const resourceKey = ability.resourceKey;
  const pool = ability.amountChoice && resourceKey ? resourceCurrent(char, resourceKey) : 0;
  const spentAmount = ability.amountChoice ? (isCure ? ability.cureCost! : Math.max(1, Math.min(chosenAmount ?? pool, pool))) : 1; // isCure implies a cureCost
  if (resourceKey) {
    const resourceUses = ability.amountChoice ? (pool > 0 ? trySpendResourceAmount(char, resourceKey, spentAmount) : undefined)
      : ability.paidWhenEmpty && paysWhenEmpty(char, ability) ? trySpendResourceAmount(char, ability.paidWhenEmpty.resource, ability.paidWhenEmpty.amount)
      : ability.resourceAmount ? trySpendResourceAmount(char, resourceKey, ability.resourceAmount)
      : trySpendResource(char, resourceKey);
    if (!resourceUses) return `No uses of ${ability.label} left`;
    await updateCharacter(cid, char.id, c => ({ ...c, resourceUses }));
    io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: char.id, resourceUses });
  }

  if (ability.spellListChoice) { await pickDivineIntervention(cid, char, chosenItem!); return undefined; } // it posts its own line
  // Font of Magic, Nature Magician and the slot swaps all gated on a "Level N" pick above, so level is set for them.
  const level = fontOfMagicLevel(chosenItem);
  if (ability.fontOfMagic) await fontOfMagic(cid, char, ability.fontOfMagic, level!);
  if (ability.wildShapeToSlot) await natureMagician(cid, char.id, level!);
  if (ability.slotForUse) await slotForUse(cid, char.id, ability.slotForUse.resource, level!);
  if (ability.useForSlot) await useForSlot(cid, char.id, ability.useForSlot);
  const crafted = await craftChosenItem(cid, char.id, ability, chosenItem);

  const on = target.id === char.id ? '' : ` on ${target.name}`;
  let what = '';
  const healLevel = ability.class ? classLevel(char, ability.class) : char.level ?? 1;
  const abilityMod = ability.healAbility ? statMod(char.stats[ability.healAbility]) : 0;
  const rolled = rollApplicableHeal(ability.onUse, healLevel, 0, (ability.addLevelToHeal ? healLevel : 0) + abilityMod);
  if (rolled) what = `, restoring ${await healOnSheet(cid, target, ability.healAbility ? Math.max(1, rolled.total) : rolled.total, ability.label)} HP`;
  if (ability.amountChoice) {
    if (isCure) { await clearCondition(cid, target.id, cureCondition!); what = `, curing ${cureCondition}`; }
    else what = `, restoring ${await healOnSheet(cid, target, ability.amountDie ? rollDice(`${spentAmount}d${ability.amountDie}`) : spentAmount, ability.label)} HP`;
  }
  const tempHpDice = resolveSpellDamageDice(ability.onUse.find(e => e.type === 'tempHp')?.scaling, char.level ?? 1, 0);
  if (tempHpDice) {
    const amount = Math.max(ability.healAbility ? 1 : 0, rollDice(tempHpDice) + abilityMod);
    const updated = await updateCharacter(cid, target.id, c => ({ ...c, tempHp: setTempHp(c.tempHp, amount) }));
    io.to(campaignRoom(cid)).emit('combat:player:tempHp', { characterId: target.id, characterName: target.name, tempHp: updated?.tempHp ?? 0 });
    what = `, gaining ${amount} Temporary Hit Points`;
  }
  // Bardic Inspiration: its die waits on the target's next d20 Test, in or out of a fight (gameTime duration).
  if (ability.hooks?.length) {
    await registerSpellHooks(getStateEngine(cid), abilityHooks(char, ability), ability.label, {
      ownerId: target.id, casterId: char.id, casterLevel: healLevel, slotLevel: 0, currentRound: 1, currentWorldTimeSecs: await getWorldTimeSecs(cid),
    });
  }

  const detail = crafted ? ` to craft a ${crafted}` : `${on}${what}${level ? ` (${chosenItem})` : ''}`;
  void postChat(cid, { text: `${char.name} uses ${ability.label}${detail}.`, senderName: 'System', timestamp: Date.now() }, [char.id]);
  return undefined;
}

/** Hit Points back on the sheet, capped at the maximum — out of a fight there's no participant to heal. A hero at 0 HP comes
 * back up with their death saves cleared. Returns the Hit Points actually regained. */
async function healOnSheet(cid: string, target: Character, amount: number, sourceName: string): Promise<number> {
  let regained = 0;
  const updated = await updateCharacter(cid, target.id, c => {
    const max = calcMaxHp(c);
    const before = c.currentHp ?? max;
    const currentHp = Math.min(max, before + amount);
    regained = currentHp - before;
    return { ...c, currentHp, ...(before <= 0 && currentHp > 0 ? { deathSaves: { successes: 0, failures: 0, stable: false } } : {}) };
  });
  if (updated) io.to(campaignRoom(cid)).emit('combat:player:heal', { characterId: target.id, characterName: target.name, healAmount: regained, currentHp: updated.currentHp ?? 0, maxHp: calcMaxHp(updated), sourceName });
  return regained;
}
