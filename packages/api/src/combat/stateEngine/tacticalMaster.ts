import type { Character, WeaponMastery } from 'shared';
import { hasFeature } from 'shared';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { getStateEngine } from '@/state.ts';

const SWAPS: WeaponMastery[] = ['Push', 'Sap', 'Slow'];

/**
 * Fighter 9 Tactical Master (2024 PHB): attacking with a weapon whose Mastery you can use, replace it with Push, Sap or
 * Slow for that attack. Asked on the hit (all three act on a hit), from the reaction sidebar — no Reaction spent; declined,
 * timed out or an AI-run fighter: the weapon's own Mastery.
 */
export async function tacticalMaster(cid: string, char: Character, mastery: WeaponMastery, targetName: string): Promise<WeaponMastery> {
  if (!hasFeature(char, 'Tactical Master')) return mastery;
  const options = SWAPS.filter(m => m !== mastery).map(m => ({ spellName: m, kind: 'tacticalMaster' as const, attackerName: char.name, targetName, sourceName: mastery }));
  const picked = await offerReaction(cid, char.id, options);
  return SWAPS.find(m => m === picked) ?? mastery;
}

/**
 * Fighter 13 Studied Attacks (2024 PHB): an attack roll that misses a creature gives Advantage on your next attack roll
 * against it before the end of your next turn — the same one-target, one-use Advantage as Vex (grantAdvantage
 * markedTargetOnly). Weapon and spell attacks both call it on the miss.
 */
export async function studiedAttacks(cid: string, char: Character, targetId: string, targetName: string, round: number): Promise<void> {
  if (!hasFeature(char, 'Studied Attacks')) return;
  await registerSpellHooks(getStateEngine(cid), [{ type: 'grantAdvantage', self: true, markedTargetOnly: true, consumeOnUse: true, duration: { until: 'endOfOwnerNextTurn' } }],
    `Studied Attacks (${targetName})`, { ownerId: char.id, casterId: char.id, casterLevel: char.level ?? 1, slotLevel: 0, currentRound: round, markedTargetId: targetId });
}
