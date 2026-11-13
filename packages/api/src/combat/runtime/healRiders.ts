import type { Character, Spell } from 'shared';
import { hasFeature } from 'shared';
import type { Encounter } from '@/domain/encounter.ts';
import { rollDice } from '@/combat/dice.ts';
import { applyHealingToCreature, applyHealingToPlayer } from '@/combat/runtime/damage.ts';
import { postChat } from '@/partyGroups.ts';

/** Life Domain 3, Disciple of Life (2024 PHB): a spell cast with a slot that restores Hit Points restores 2 + the slot's level more to each creature it heals, on the turn it's cast. */
export function discipleOfLife(char: Character, slotLevel: number): number {
  return slotLevel > 0 && hasFeature(char, 'Disciple of Life') ? 2 + slotLevel : 0;
}

/**
 * Preserve Life's pool divided among the targets, in the order picked: only a Bloodied one (at half its Hit Point
 * maximum or less) takes a share, and none past half its maximum. ponytail: RAW lets the cleric split it however they
 * like — pick order fills each in turn; add a per-target amount picker if players want to spread it thinner.
 */
export function healPoolShares(pool: number, targets: { id: string; currentHp: number; maxHp: number }[]): Map<string, number> {
  const shares = new Map<string, number>();
  let left = pool;
  for (const t of targets) {
    // Half its max is both the Bloodied line and the ceiling: a creature above it has no room and takes nothing.
    const share = Math.min(left, Math.floor(t.maxHp / 2) - t.currentHp);
    if (share > 0 && !shares.has(t.id)) { shares.set(t.id, share); left -= share; }
  }
  return shares;
}

/**
 * A save spell's heal for one creature in its area (Land's Aid): of the caster's side in `areaIds` (the caster too), the
 * one lowest on Hit Points for its maximum that's hurt at all. ponytail: RAW, the caster chooses — the most hurt is the
 * pick nearly every time; add a target picker if a player wants another.
 */
export async function healOneInArea(cid: string, encounter: Encounter, casterId: string, spell: Spell, areaIds: string[], dice: string): Promise<void> {
  const caster = encounter.findParticipant(casterId);
  const hurt = areaIds.flatMap(id => encounter.findParticipant(id) ?? [])
    .filter(p => caster && p.teamId === caster.teamId && !p.isDead() && p.currentHp < p.maxHp)
    .sort((a, b) => a.currentHp / a.maxHp - b.currentHp / b.maxHp)[0];
  if (!hurt) return;
  const amount = rollDice(dice);
  if (hurt.isPlayer) applyHealingToPlayer(cid, hurt, hurt.id, amount, spell.name, casterId);
  else applyHealingToCreature(cid, hurt.id, amount);
  void postChat(cid, { text: `${spell.name} restores ${amount} Hit Points to ${hurt.name}.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}
