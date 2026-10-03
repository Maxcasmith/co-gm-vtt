import type { TurnContext } from 'shared';
import { Hook } from '../Hook.ts';

/**
 * Its owner's movement doesn't provoke Opportunity Attacks while it is registered (Zephyr Strike).
 * Pure bookkeeping like ActionUnlockHook: checkOpportunityAttacks asks the engine
 * (hasHookOwnedBy(mover, 'provokeImmunity')) before it looks at a single reactor.
 */
export class ProvokeImmunityHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  apply(): void {}
}
