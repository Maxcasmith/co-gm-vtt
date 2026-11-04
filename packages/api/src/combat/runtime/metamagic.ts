import type { Character, Spell } from 'shared';
import { METAMAGIC_COST, applyMetamagic, statMod, metamagicCastBlocker, trySpendResourceAmount, withWandDamageType } from 'shared';
import { updateCharacter } from '../../storage.ts';
import { io, campaignRoom } from '../../state.ts';
import { findSpell } from '../../routes/spells.ts';

/**
 * A cast shaped by Metamagic (shared metamagic.ts): rebuilt from the catalogue's copy — the client's may already show
 * the option's changes — then shaped. Returns why it can't be (not known, no points, doesn't fit), or the spell.
 */
export function metamagicSpell(char: Character, sent: Spell, option: string, chosenDamageType: string | undefined): { spell: Spell } | { refusal: string } {
  const base = withWandDamageType(char, findSpell(sent.name) ?? sent, chosenDamageType);
  const refusal = metamagicCastBlocker(char, base, option);
  return refusal ? { refusal } : { spell: applyMetamagic(base, option) };
}

/** Spends the option's Sorcery Points — called once the cast is going ahead (its action spent). */
export async function spendMetamagic(cid: string, char: Character, option: string): Promise<void> {
  const resourceUses = trySpendResourceAmount(char, 'sorceryPoints', METAMAGIC_COST[option] ?? 0);
  if (!resourceUses) return;
  await updateCharacter(cid, char.id, c => ({ ...c, resourceUses: { ...c.resourceUses, sorceryPoints: resourceUses['sorceryPoints']! } }));
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: char.id, resourceUses });
}

/** Empowered Spell's rerolls on this cast's damage: the Charisma modifier's worth of dice (at least one), none without it. */
export function empowerDice(char: Character, spell: Spell): number {
  return spell.combat?.metamagic === 'Empowered Spell' ? Math.max(1, statMod(char.stats.cha)) : 0;
}
