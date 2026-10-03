import { fightOf, positionsOf, getStateEngine } from '../../state.ts';
import { tokenKey } from '../ai/planEvaluator.ts';
import type { Participant } from '../../domain/encounter.ts';
import { TetherHook } from '../stateEngine/hooks/TetherHook.ts';
import { endSpellEarly } from './spellEnd.ts';

const tethersHeldBy = (cid: string, ownerId: string): TetherHook[] =>
  getStateEngine(cid).getHooksOwnedBy(ownerId, 'tether').filter((h): h is TetherHook => h instanceof TetherHook);

const tethersCastBy = (cid: string, casterId: string): TetherHook[] =>
  getStateEngine(cid).getHooksByKind('tether').filter((h): h is TetherHook => h instanceof TetherHook && h.casterId === casterId);

const distFt = (a: { gx: number; gy: number }, b: { gx: number; gy: number }) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy)) * 5;

function cellOf(cid: string, p: Participant | undefined): { gx: number; gy: number } | undefined {
  return p ? positionsOf(cid, tokenKey(p))[tokenKey(p)] : undefined;
}

/** Why the creature may not willingly step onto (gx, gy), or undefined when nothing tethers it there. */
export function tetherBlocks(cid: string, moverId: string, to: { gx: number; gy: number }): string | undefined {
  const fight = fightOf(cid, moverId);
  for (const hook of tethersHeldBy(cid, moverId)) {
    const caster = cellOf(cid, fight?.findParticipant(hook.casterId));
    if (caster && distFt(caster, to) > hook.tetherFt) return `${hook.source}: you can't willingly move more than ${hook.tetherFt} feet from ${fight?.findParticipant(hook.casterId)?.name ?? 'the caster'}`;
  }
  return undefined;
}

/** Whoever the caster just made an attack roll against or cast a spell on — a duel they hold ends if any is not the duelled creature. */
export async function endTethersOnCasterTargets(cid: string, casterId: string, targetIds: string[]): Promise<void> {
  for (const hook of tethersCastBy(cid, casterId)) {
    if (hook.endsOnCasterTargetsOthers && targetIds.some(id => id !== hook.ownerId)) await endSpellEarly(cid, hook);
  }
}

/** The caster's turn is over: a tether they hold ends if the creature is now farther away than it allows. */
export async function endTethersAtTurnEnd(cid: string, casterId: string): Promise<void> {
  const fight = fightOf(cid, casterId);
  const caster = cellOf(cid, fight?.findParticipant(casterId));
  if (!caster) return;
  for (const hook of tethersCastBy(cid, casterId)) {
    const owner = cellOf(cid, fight?.findParticipant(hook.ownerId));
    if (owner && distFt(caster, owner) > hook.tetherFt) await endSpellEarly(cid, hook);
  }
}

/** A creature of the caster's side damaged the owner: ends every tether that says so. */
export async function endTethersOnAllyDamage(cid: string, ownerId: string, sourceId: string | undefined, sameTeam: (a: string, b: string) => boolean): Promise<void> {
  for (const hook of tethersHeldBy(cid, ownerId)) {
    if (hook.endsIfAllyDamages && sourceId && sourceId !== hook.casterId && sameTeam(hook.casterId, sourceId)) await endSpellEarly(cid, hook);
  }
}
