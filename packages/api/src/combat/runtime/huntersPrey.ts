import type { Character, Weapon } from 'shared';
import { hasFeature, huntersPrey } from 'shared';
import { fightOf, playerSocketIds } from '@/state.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { withinFt } from '@/combat/runtime/proximity.ts';
import { postChat } from '@/partyGroups.ts';

/**
 * Hunter 3, Hunter's Lore (2024 PHB): while a creature is marked by your Hunter's Mark, you know whether it has any
 * Immunities, Resistances or Vulnerabilities, and what they are — told to the ranger the moment the mark lands on it.
 */
export async function huntersLore(cid: string, char: Character, targetId: string): Promise<void> {
  if (!hasFeature(char, "Hunter's Lore")) return;
  const target = fightOf(cid, char.id)?.findParticipant(targetId);
  const c = target?.creature;
  if (!target || !c) return;
  const list = (label: string, xs: readonly string[] | undefined) => (xs?.length ? `${label}: ${xs.join(', ')}` : undefined);
  const known = [list('Immune', c.damageImmunities), list('Resistant', c.damageResistances), list('Vulnerable', c.damageVulnerabilities)].filter(Boolean);
  const text = `Hunter's Lore — ${target.name}: ${known.length ? known.join('. ') : 'no Immunities, Resistances or Vulnerabilities'}.`;
  await postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [char.id]);
}

/**
 * Hunter 3, Hunter's Prey — Horde Breaker (2024 PHB): once on each of your turns when you make an attack with a weapon,
 * you can make another attack with the same weapon against a different creature within 5 feet of the original target
 * and within the weapon's range. Offered after the attack (hit or miss) from the reaction sidebar (no Reaction spent);
 * an AI-run ranger takes the first one in reach. `swing` makes the free attack (resolvePlayerAttack, no action spent).
 */
export async function hordeBreaker(cid: string, char: Character, attackerName: string, firstId: string, weapon: Weapon, swing: (targetId: string) => Promise<unknown>): Promise<void> {
  const fight = fightOf(cid, char.id);
  const me = fight?.findParticipant(char.id);
  if (!fight || !me || me.hordeBreakerUsed || fight.currentActor?.id !== char.id || !huntersPrey(char, 'Horde Breaker')) return;
  const near = fight.enemies.filter(e => !e.isDead() && e.id !== firstId && withinFt(cid, e.id, firstId, 5) && withinFt(cid, char.id, e.id, weapon.range));
  if (!near.length) return;
  let pick: string | undefined;
  if (playerSocketIds.get(char.id)) {
    const options = near.map(e => ({ spellName: 'Horde Breaker', key: e.id, kind: 'hordeBreaker' as const, attackerName, sourceName: weapon.name, targetName: e.name }));
    pick = (await offerReaction(cid, char.id, options)) ?? undefined;
  } else {
    pick = near[0]!.id;
  }
  if (!pick || !near.some(e => e.id === pick) || me.hordeBreakerUsed) return;
  me.hordeBreakerUsed = true;
  await swing(pick);
}
