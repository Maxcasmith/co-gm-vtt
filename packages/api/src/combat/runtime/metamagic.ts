import type { Character, Spell } from 'shared';
import { applyMetamagics, hasFeature, statMod, metamagicCost, metamagicPlanBlocker, trySpendResourceAmount, withWandDamageType } from 'shared';
import { fightOf, getStateEngine } from '@/state.ts';
import { updateCharacter } from '../../storage.ts';
import { io, campaignRoom } from '../../state.ts';
import { findSpell } from '../../routes/spells.ts';

/**
 * A cast shaped by Metamagic (shared metamagic.ts): rebuilt from the catalogue's copy — the client's may already show
 * the option's changes — then shaped. Returns why it can't be (not known, no points, doesn't fit), or the spell.
 */
export function metamagicSpell(cid: string, char: Character, sent: Spell, options: string[], chosenDamageType: string | undefined): { spell: Spell } | { refusal: string } {
  const base = withWandDamageType(char, findSpell(sent.name) ?? sent, chosenDamageType);
  const refusal = metamagicPlanBlocker(char, base, options, getStateEngine(cid).hasHookFromSource(char.id, 'Innate Sorcery'), apotheosisFree(cid, char));
  return refusal ? { refusal } : { spell: applyMetamagics(base, options) };
}

/** Sorcerer 20 Arcane Apotheosis: with Innate Sorcery active, one Metamagic option a turn costs no Sorcery Points — not yet
 * used this turn (Participant.apotheosisTurn: the fight, round and whose turn). */
function apotheosisTurnKey(cid: string, charId: string): string | undefined {
  const fight = fightOf(cid, charId);
  return fight ? `${fight.id}:${fight.currentRound?.number ?? 0}:${fight.currentActor?.id ?? ''}` : undefined;
}
function apotheosisFree(cid: string, char: Character): boolean {
  const key = apotheosisTurnKey(cid, char.id);
  return !!key && hasFeature(char, 'Arcane Apotheosis') && getStateEngine(cid).hasHookFromSource(char.id, 'Innate Sorcery')
    && fightOf(cid, char.id)?.findParticipant(char.id)?.apotheosisTurn !== key;
}

/** Spends the options' Sorcery Points — called once the cast is going ahead (its action spent). */
export async function spendMetamagic(cid: string, char: Character, options: string[]): Promise<void> {
  const free = apotheosisFree(cid, char);
  if (free) fightOf(cid, char.id)!.findParticipant(char.id)!.apotheosisTurn = apotheosisTurnKey(cid, char.id);
  const cost = metamagicCost(options, free);
  if (cost <= 0) return;
  const resourceUses = trySpendResourceAmount(char, 'sorceryPoints', cost);
  if (!resourceUses) return;
  await updateCharacter(cid, char.id, c => ({ ...c, resourceUses: { ...c.resourceUses, sorceryPoints: resourceUses['sorceryPoints']! } }));
  io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: char.id, resourceUses });
}

/** Empowered Spell's rerolls on this cast's damage: the Charisma modifier's worth of dice (at least one), none without it. */
export function empowerDice(char: Character, spell: Spell): number {
  return spell.combat?.metamagic?.includes('Empowered Spell') ? Math.max(1, statMod(char.stats.cha)) : 0;
}
