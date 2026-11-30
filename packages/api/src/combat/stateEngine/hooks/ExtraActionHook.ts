import type { TurnContext } from 'shared';
import { Hook } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { fightOf } from '@/state.ts';
import { emitResources } from '@/combat/runtime/shared.ts';

/**
 * One more action at the start of each of its owner's turns (Haste). Registered after the turn's refill, so it adds to it.
 * ponytail: RAW the extra action is only Attack (one attack), Dash, Disengage, Hide or Utilize — not enforced; it's a
 * plain action here.
 */
export class ExtraActionHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  async apply(_ctx: TurnContext, engine: StateEngine): Promise<void> {
    const me = fightOf(engine.campaignId, this.ownerId)?.findParticipant(this.ownerId);
    if (!me || me.isDead()) return;
    me.actionsRemaining += 1;
    emitResources(engine.campaignId, me);
  }
}
