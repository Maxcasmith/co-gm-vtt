// Red-hot metal (2024 Heat Metal, meta `heatsMetal`): the creature holding or wearing the metal takes the damage, then a Con
// save — a failure drops it if it can (a hero's held weapon: dropHeldItems); one still holding or wearing it (a save made, armor,
// or a creature, which has nothing to drop) has Disadvantage on attack rolls and ability checks until the start of the caster's
// next turn. Re-heating on a later turn is the spell's `sustainedRecast` (a Bonus Action, no slot), on the creature the
// concentration already holds.
import type { AbilityKey, Spell } from 'shared';
import { resolveSpellDamageDice } from 'shared';
import { fightOf, getStateEngine } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { rollDice } from '@/combat/dice.ts';
import { rollSavingThrow, emitCombatRoll } from '@/combat/runtime/rolls.ts';
import { concentrationLinkOf, isConcentratingOn, linkConcentrationTarget } from '@/combat/runtime/concentration.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { postChat } from '@/partyGroups.ts';

const ABILITIES: AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

/** A hero holds or wears metal when a weapon is in hand or body armor is worn; a creature is taken to (its weapons, its armor). */
async function wearsMetal(cid: string, id: string): Promise<boolean> {
  const char = await getCharacter(cid, id);
  return !char || !!(char.equipment?.mainHand || char.equipment?.offHand || char.equipment?.body);
}

/** Who is being heated: the concentration's creature on a re-cast, else the target picked. */
async function heatedId(cid: string, casterId: string, spell: Spell, targetIds: string[], reheat?: boolean): Promise<string | undefined> {
  if (reheat ?? await isConcentratingOn(cid, casterId, spell.name)) return (await concentrationLinkOf(cid, casterId, spell.name))?.targetIds[0];
  return targetIds.find(id => id !== casterId);
}

export async function heatMetalBlocker(cid: string, casterId: string, spell: Spell, targetIds: string[]): Promise<string | undefined> {
  if (!spell.combat?.heatsMetal) return undefined;
  const id = await heatedId(cid, casterId, spell, targetIds);
  if (!id) return `${spell.name} needs a creature holding or wearing metal.`;
  return (await wearsMetal(cid, id)) ? undefined : `${spell.name}: that creature holds and wears no metal.`;
}

export async function resolveHeatMetal(cid: string, casterId: string, spell: Spell, casterLevel: number, slotLevel: number, dc: number, targetIds: string[], reheat: boolean): Promise<void> {
  const h = spell.combat?.heatsMetal;
  const id = h && await heatedId(cid, casterId, spell, targetIds, reheat);
  const target = id ? fightOf(cid, id)?.findParticipant(id) : undefined;
  if (!h || !id || !target) return;
  await linkConcentrationTarget(cid, casterId, spell.name, id);
  const dice = resolveSpellDamageDice(h.dice, casterLevel, slotLevel) ?? h.dice.base ?? '2d8';
  const { dealDamage } = await import('@/combat/ai/executor.ts');
  await dealDamage(cid, casterId, spell.name, target, rollDice(dice), 'Fire');
  const { saved, breakdown } = await rollSavingThrow(cid, id, 'con', dc, [], [], true);
  emitCombatRoll(cid, id, { actorName: target.name, label: `CON save vs ${spell.name}`, dc, success: saved, breakdown });
  const char = await getCharacter(cid, id);
  let dropped = false;
  if (!saved && char && (char.equipment?.mainHand || char.equipment?.offHand)) {
    const { dropHeldItems } = await import('@/socketHandlers/inventory.ts');
    dropped = (await dropHeldItems(cid, id)).length > 0;
  }
  if (!dropped) {
    const dur = { until: 'startOfCasterNextTurn' as const };
    await registerSpellHooks(getStateEngine(cid), [
      { type: 'grantAdvantage', self: true, disadvantage: true, duration: dur },
      ...ABILITIES.map(a => ({ type: 'abilityCheckMode' as const, checkAbility: a, duration: dur })),
    ], `${spell.name} (scorched)`, { ownerId: id, casterId, casterLevel, slotLevel, currentRound: fightOf(cid, id)?.currentRound?.number ?? 1 });
  }
  await postChat(cid, { text: `${target.name} ${dropped ? 'drops the searing metal' : 'keeps hold of the searing metal — Disadvantage on attacks and checks'}.`, senderName: 'Combat', timestamp: Date.now() }, [casterId]);
}
