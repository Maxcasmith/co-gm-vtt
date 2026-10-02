import type { TurnContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';

/**
 * Marks its owner as unable to regain Hit Points (Chill Touch's "can't regain Hit Points until the
 * end of your next turn"). Query-only like SanctuaryWardHook: nothing reads apply(); the heal
 * choke points (applyHealingToPlayer/Creature, a drunk potion) ask healingBlocked() in
 * combat/runtime/damage.ts. Temp HP is not regaining Hit Points, so it is untouched.
 */
export class HealingBlockHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  apply(): void {}
}
