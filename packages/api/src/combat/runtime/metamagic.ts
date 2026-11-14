import type { Character, Spell } from 'shared';
import { METAMAGIC_COST, applyMetamagics, statMod, metamagicPlanBlocker, trySpendResourceAmount, withWandDamageType } from 'shared';
import { getStateEngine } from '@/state.ts';
import { updateCharacter } from '../../storage.ts';
import { io, campaignRoom } from '../../state.ts';
import { findSpell } from '../../routes/spells.ts';

/**
 * A cast shaped by Metamagic (shared metamagic.ts): rebuilt from the catalogue's copy — the client's may already show
 * the option's changes — then shaped. Returns why it can't be (not known, no points, doesn't fit), or the spell.
 */
export function metamagicSpell(cid: string, char: Character, sent: Spell, options: string[], chosenDamageType: string | undefined): { spell: Spell } | { refusal: string } {
  const base = withWandDamageType(char, findSpell(sent.name) ?? sent, chosenDamageType);
  const refusal = metamagicPlanBlocker(char, base, options, getStateEngine(cid).hasHookFromSource(char.id, 'Innate Sorcery'));
  return refusal ? { refusal } : { spell: applyMetamagics(base, options) };
}

/** Spends the options' Sorcery Points — called once the cast is going ahead (its action spent). */
export async function spendMetamagic(cid: string, char: Character, options: string[]): Promise<void> {
  const resourceUses = trySpendResourceAmount(char, 'sorceryPoints', options.reduce((sum, o) => sum + (METAMAGIC_COST[o] ?? 0), 0));
  if (!resourceUses) return;
  await updateCharacter(cid, char.id, c => ({ ...c, resourceUses: { ...c.resourceUses, sorceryPoints: resourceUses['sorceryPoints']! } }));
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: char.id, resourceUses });
}

/** Empowered Spell's rerolls on this cast's damage: the Charisma modifier's worth of dice (at least one), none without it. */
export function empowerDice(char: Character, spell: Spell): number {
  return spell.combat?.metamagic?.includes('Empowered Spell') ? Math.max(1, statMod(char.stats.cha)) : 0;
}
