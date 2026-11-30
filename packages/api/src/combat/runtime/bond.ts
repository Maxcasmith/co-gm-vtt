// Bonds between a caster and one creature (2024 Warding Bond, hook ShareDamageHook): refused on yourself or a hostile
// creature, ended by distance (swept here after a move and at the end of each turn), by the caster dropping to 0 HP (the
// hook), and by the spell being cast again on either of the pair (endBondsInvolving, before the new one is laid).
import type { Spell } from 'shared';
import { fightOf, getStateEngine } from '@/state.ts';
import { endSpellEarly } from '@/combat/runtime/spellEnd.ts';
import { ShareDamageHook } from '@/combat/stateEngine/hooks/ShareDamageHook.ts';

const bonds = (cid: string) => getStateEngine(cid).getHooksByKind('shareDamage').filter((h): h is ShareDamageHook => h instanceof ShareDamageHook);
const bondsLike = (spell: Spell) => !!spell.combat?.hooks?.some(h => h.type === 'shareDamage');

/** Why a bond spell can't be cast at these targets: it must be another creature, one not hostile to the caster. */
export function bondBlocker(cid: string, casterId: string, spell: Spell, targetIds: string[]): string | undefined {
  if (!bondsLike(spell)) return undefined;
  if (!targetIds.length || targetIds.includes(casterId)) return `${spell.name} needs another creature to touch.`;
  const fight = fightOf(cid, casterId);
  const me = fight?.findParticipant(casterId);
  const hostile = targetIds.find(id => { const t = fight?.findParticipant(id); return me && t && t.teamId !== me.teamId; });
  return hostile ? `${spell.name} needs a willing creature — ${fight!.findParticipant(hostile)!.name} isn't.` : undefined;
}

/** Ends every bond from `spell` that either of `ids` is part of (cast again on either of them). */
export async function endBondsInvolving(cid: string, spell: Spell, ids: string[]): Promise<void> {
  if (!bondsLike(spell)) return;
  for (const b of bonds(cid)) if (b.source === spell.name && (ids.includes(b.ownerId) || ids.includes(b.casterId))) await endSpellEarly(cid, b);
}

/** Ends every bond whose pair are now too far apart, or whose caster is down. Cheap when there are none. */
export async function endBondsApart(cid: string): Promise<void> {
  const engine = getStateEngine(cid);
  for (const b of bonds(cid)) if (b.broken(engine)) await endSpellEarly(cid, b);
}
