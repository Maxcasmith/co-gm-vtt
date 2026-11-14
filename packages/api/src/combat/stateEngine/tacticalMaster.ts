import type { Character, WeaponMastery } from 'shared';
import { hasFeature } from 'shared';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';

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
