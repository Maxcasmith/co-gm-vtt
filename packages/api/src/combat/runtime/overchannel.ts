import type { Spell } from 'shared';
import { hasFeature, spellClassFor } from 'shared';
import { fightOf } from '@/state.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { findSpell } from '@/routes/spells.ts';
import { emitResources } from '@/combat/runtime/shared.ts';
import { applyDamageToPlayer } from '@/combat/runtime/damage.ts';
import { rollDice } from '@/combat/dice.ts';
import { postChat } from '@/partyGroups.ts';
import { maxDamageDice } from '@/combat/maxDamage.ts';

export const OVERCHANNEL = 'Overchannel';
/** Uses since the last Long Rest (not a pool — cleared by applyResourceRestRegain on a Long Rest). */
export const OVERCHANNEL_USES = 'overchannelUses';

/**
 * Evoker 14 Overchannel (2024 PHB): armed from the HUD (the "Overchannel" badge, AbilityDef.activeEffect), the next level 1-5
 * Wizard spell that deals damage deals the most it can. The first use each Long Rest is free; every later one costs the wizard
 * 2d12 Necrotic per spell level, 1d12 more per level each time after — damage that ignores Resistance and Immunity. Runs
 * `cast` (the ordinary resolution); a cast that didn't go ahead (no slot spent) keeps the badge and costs nothing.
 */
export async function withOverchannel(cid: string, casterId: string, sent: Spell, slotLevel: number, cast: () => Promise<unknown>): Promise<void> {
  const me = fightOf(cid, casterId)?.findParticipant(casterId);
  const char = await getCharacter(cid, casterId);
  const spell = findSpell(sent.name) ?? sent;
  const damages = !!spell.combat?.onHit?.some(e => e.type === 'damage');
  if (!me?.activeEffects.includes(OVERCHANNEL) || !char || !hasFeature(char, OVERCHANNEL) || spell.level < 1 || spell.level > 5 || !damages || spellClassFor(char, spell.name) !== 'Wizard') {
    await cast();
    return;
  }
  const spent = (c: typeof char) => (c.spellSlotsUsed ?? []).reduce((a, b) => a + b, 0) + (c.pactSlotsUsed ?? 0);
  const before = spent(char);
  await maxDamageDice.run(true, cast);
  const after = await getCharacter(cid, casterId);
  if (!after || spent(after) <= before) return; // refused: the badge stays
  me.activeEffects = me.activeEffects.filter(e => e !== OVERCHANNEL);
  emitResources(cid, me);
  const uses = after.resourceUses?.[OVERCHANNEL_USES] ?? 0;
  await updateCharacter(cid, casterId, c => ({ ...c, resourceUses: { ...c.resourceUses, [OVERCHANNEL_USES]: uses + 1 } }));
  if (uses === 0) return;
  const level = Math.max(spell.level, slotLevel); // "each level of the spell": the level it was cast at
  const backlash = rollDice(`${(1 + uses) * level}d12`);
  await applyDamageToPlayer(cid, me, backlash, { charId: casterId, sourceName: OVERCHANNEL, damageType: 'Necrotic' });
  void postChat(cid, { text: `${char.name} overchannels ${spell.name} — and pays ${backlash} Necrotic damage.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}
