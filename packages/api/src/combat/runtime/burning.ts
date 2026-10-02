import { BURNING_DICE, BURNING_TYPE } from 'shared';
import { getStateEngine } from '../../state.ts';
import { RecurringDamageHook } from '../stateEngine/hooks/RecurringDamageHook.ts';
import { clearCondition } from './statusEffects.ts';

/**
 * The 2024 Burning hazard on a creature: 1d4 Fire at the start of each of its turns until put out.
 * Any source can apply the Burning condition; one that brings its own damage hook (Searing Smite)
 * keeps it, anything else gets this standard one. Put out by taking an action to drop Prone and roll
 * on the ground (extinguishBurning), or by being doused, submerged or smothered.
 */
const hookId = (targetId: string) => `burning:${targetId}`;

const hasBurningHook = (targetId: string, cid: string): boolean =>
  getStateEngine(cid).getHooksOwnedBy(targetId, 'recurringDamage')
    .some(h => h instanceof RecurringDamageHook && h.conditionName === 'Burning');

/** Gives a creature that just became Burning the standard 1d4 tick, unless a spell already did. */
export function ensureBurningHook(cid: string, targetId: string): void {
  if (hasBurningHook(targetId, cid)) return;
  getStateEngine(cid).register(new RecurringDamageHook({
    id: hookId(targetId), ownerId: targetId, source: 'Burning', kind: 'recurringDamage',
    casterId: targetId, casterLevel: 1, slotLevel: 0,
    scaling: { mode: 'spell-slot', base: BURNING_DICE, tiers: [] }, damageType: BURNING_TYPE, conditionName: 'Burning',
  }));
}

/** Whether the creature is burning with the standard hazard (a spell's own Burning, Searing Smite's, is ended by that spell). */
export function hasStandardBurning(cid: string, targetId: string): boolean {
  return getStateEngine(cid).getHooksOwnedBy(targetId, 'recurringDamage').some(h => h.id === hookId(targetId));
}

/** Puts out the standard Burning on a creature (2024: roll on the ground — the caller applies Prone). False if it isn't on fire that way. */
export async function extinguishBurning(cid: string, targetId: string): Promise<boolean> {
  if (!hasStandardBurning(cid, targetId)) return false;
  getStateEngine(cid).unregister(hookId(targetId));
  await clearCondition(cid, targetId, 'Burning');
  return true;
}
