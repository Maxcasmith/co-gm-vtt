// A spell that tests its own caster first (meta `selfSave`, Contact Other Plane's DC 15 Int save): a failure is the damage and a
// condition that lasts until a Long Rest (ActiveCondition.untilLongRest — restHooks.ts lifts it), and the spell ends there; a
// success goes on to the spell's DM ruling. Cast out of a fight (its casting time), so the damage is on the sheet.
import type { Spell } from 'shared';
import { campaignRoom, fightOf, io } from '@/state.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { postChat } from '@/partyGroups.ts';
import { rollDice } from '@/combat/dice.ts';
import { emitCombatRoll, rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { applyDamageToPlayer } from '@/combat/runtime/damage.ts';

/** True when the caster made the save (the spell goes on). */
export async function casterSaves(cid: string, casterId: string, casterName: string, spell: Spell): Promise<boolean> {
  const s = spell.combat?.selfSave;
  if (!s) return true;
  const { saved, breakdown } = await rollSavingThrow(cid, casterId, s.ability, s.dc, [], [], true);
  emitCombatRoll(cid, casterId, { actorName: casterName, label: `${s.ability.toUpperCase()} save vs ${spell.name}`, dc: s.dc, success: saved, breakdown });
  if (saved) return true;
  const amount = rollDice(s.dice);
  const p = fightOf(cid, casterId)?.findParticipant(casterId);
  if (p) await applyDamageToPlayer(cid, p, amount, { sourceId: casterId, damageType: s.damageType });
  else await updateCharacter(cid, casterId, c => ({ ...c, currentHp: Math.max(0, (c.currentHp ?? 0) - amount) }));
  await applyCondition(cid, casterId, s.condition, casterId);
  await updateCharacter(cid, casterId, c => ({ ...c, conditions: (c.conditions ?? []).map(x => x.name === s.condition ? { ...x, untilLongRest: true } : x) }));
  io.to(campaignRoom(cid)).emit('character:reward:update', { characterId: casterId });
  void postChat(cid, { text: `${casterName} casts ${spell.name} — the contact breaks their mind: ${amount} ${s.damageType} damage, and ${s.condition} until a Long Rest.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
  return false;
}

/** A Long Rest ends what lasts until one. */
export async function endUntilLongRest(cid: string, charId: string): Promise<void> {
  const char = await getCharacter(cid, charId);
  const ending = (char?.conditions ?? []).filter(c => c.untilLongRest);
  if (!ending.length) return;
  const { clearCondition } = await import('@/combat/runtime/statusEffects.ts');
  for (const c of ending) await clearCondition(cid, charId, c.name);
}
