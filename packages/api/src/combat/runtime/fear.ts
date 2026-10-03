import type { Condition, RollModeSource } from 'shared';
import { fightOf, positionsOf, getStateEngine } from '../../state.ts';
import { canSee } from './proximity.ts';
import { RecurringDamageHook } from '../stateEngine/hooks/RecurringDamageHook.ts';
import { tokenKey } from '../ai/planEvaluator.ts';
import { dis } from '../dice.ts';

/**
 * Whoever put `name` on `actorId`: the casters behind the hooks that track that condition. A condition applied with no hook behind it
 * (a bare marker) has no source, and nothing that depends on knowing the source applies.
 */
export function conditionSourcesOf(cid: string, actorId: string, name: Condition): string[] {
  return getStateEngine(cid).getHooksOwnedBy(actorId, 'recurringDamage')
    .filter((h): h is RecurringDamageHook => h instanceof RecurringDamageHook && h.tracks(name))
    .map(h => h.casterId);
}

const distFt = (a: { gx: number; gy: number }, b: { gx: number; gy: number }) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy)) * 5;

/**
 * 2024 PHB Frightened: "Disadvantage on ability checks and attack rolls while the source of the fear is within line of sight."
 * Feeds the d20's mode sources for any attack or check the frightened creature makes.
 */
export function frightenedModeSources(cid: string, actorId: string): RollModeSource[] {
  return conditionSourcesOf(cid, actorId, 'Frightened').some(sourceId => canSee(cid, actorId, sourceId)) ? [dis('Frightened')] : [];
}

/**
 * "Can't willingly move closer to the source of its fear": why a willing move to `to` is refused, or undefined. With `via`
 * (the cells walked, in order) every step is held to it, so a route that closes in and backs off again is refused too; without it
 * only the destination is compared with where the mover stands.
 */
export function fearBlocks(cid: string, moverId: string, to: { gx: number; gy: number }, via?: { gx: number; gy: number }[]): string | undefined {
  const fight = fightOf(cid, moverId);
  const me = fight?.findParticipant(moverId);
  const from = me ? positionsOf(cid, tokenKey(me))[tokenKey(me)] : undefined;
  if (!from) return undefined;
  const steps = [from, ...(via?.length ? via : [to])];
  for (const sourceId of conditionSourcesOf(cid, moverId, 'Frightened')) {
    const source = fight?.findParticipant(sourceId);
    const there = source ? positionsOf(cid, tokenKey(source))[tokenKey(source)] : undefined;
    if (there && steps.slice(1).some((step, i) => distFt(step, there) < distFt(steps[i]!, there))) return `Frightened: you can't willingly move closer to ${source!.name}`;
  }
  return undefined;
}
