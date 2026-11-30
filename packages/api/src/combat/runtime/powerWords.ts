// The power words (meta `powerWord`): no save, no roll — a creature at `maxHp` Hit Points or fewer takes the word's `hooks`
// (Power Word Stun's Stunned), one with more its `elseHooks` (Speed 0 to the caster's next turn). A creature's HP is its
// stat block's live count (`creature.currentHp`).
import type { Spell } from 'shared';
import { fightOf, getStateEngine } from '@/state.ts';
import { postChat } from '@/partyGroups.ts';
import { rollDice } from '@/combat/dice.ts';

export async function speakPowerWord(cid: string, casterId: string, casterName: string, spell: Spell, slotLevel: number, casterLevel: number, targetIds: string[], dc: number): Promise<void> {
  const meta = spell.combat?.powerWord;
  const fight = fightOf(cid, casterId);
  if (!meta || !fight) return;
  const { registerSpellHooks } = await import('@/combat/stateEngine/registerSpellHooks.ts');
  for (const id of targetIds) {
    const p = fight.findParticipant(id);
    if (!p || p.isDead()) continue;
    const hp = p.creature?.currentHp ?? p.currentHp;
    if (meta.kills) { // Power Word Kill
      const { applyDamageToCreature, applyDamageToPlayer } = await import('@/combat/runtime/damage.ts');
      const amount = hp <= meta.maxHp ? hp + (p.isPlayer ? p.maxHp : 0) : meta.elseDamage ? rollDice(meta.elseDamage.dice) : 0;
      const opts = { sourceId: casterId, damageType: meta.elseDamage?.damageType ?? 'Psychic' };
      if (amount > 0) { if (p.isPlayer) await applyDamageToPlayer(cid, p, amount, opts); else await applyDamageToCreature(cid, p.id, amount, opts); }
      void postChat(cid, { text: `${casterName} speaks ${spell.name} — ${hp <= meta.maxHp ? `${p.name} dies` : `${p.name} takes ${amount} Psychic`}.`, senderName: 'Combat', timestamp: Date.now() }, [casterId]);
      continue;
    }
    const hooks = hp <= meta.maxHp ? meta.hooks : meta.elseHooks ?? [];
    if (hooks.length) await registerSpellHooks(getStateEngine(cid), hooks, spell.name, { ownerId: id, casterId, casterLevel, slotLevel, currentRound: fight.currentRound?.number ?? 1, dc });
    void postChat(cid, { text: `${casterName} speaks ${spell.name} — ${p.name} ${hp <= meta.maxHp ? 'is overwhelmed' : 'reels, rooted to the spot'}.`, senderName: 'Combat', timestamp: Date.now() }, [casterId]);
  }
}

/** Mass Heal: the pool shared among the targets in the order picked, each up to its maximum. */
export async function healFromPool(cid: string, casterId: string, spell: Spell, targetIds: string[]): Promise<void> {
  const fight = fightOf(cid, casterId);
  let left = spell.combat?.sharedHeal ?? 0;
  if (!fight) return;
  const { applyHealingToCreature, applyHealingToPlayer } = await import('@/combat/runtime/damage.ts');
  for (const id of targetIds) {
    const p = fight.findParticipant(id);
    if (!p || p.isDead() || left <= 0) continue;
    const share = Math.min(left, p.creature ? p.creature.hp - p.creature.currentHp : p.maxHp - p.currentHp);
    if (share <= 0) continue;
    left -= share;
    if (p.isPlayer) applyHealingToPlayer(cid, p, p.id, share, spell.name, casterId);
    else applyHealingToCreature(cid, p.id, share);
  }
}

