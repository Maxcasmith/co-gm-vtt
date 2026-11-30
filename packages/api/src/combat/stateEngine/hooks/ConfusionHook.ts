import type { TurnContext } from 'shared';
import { Hook } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { fightOf } from '@/state.ts';
import { rollDice } from '@/combat/dice.ts';
import { emitResources } from '@/combat/runtime/shared.ts';
import { postChat } from '@/partyGroups.ts';

/**
 * A confused mind (Confusion): no Bonus Action on its turns, and a d10 at the start of each sets the turn — 1: it wanders
 * (no action); 2-6: it does nothing at all; 7-10: it acts (ponytail: 7-8's "one melee attack at a random creature in
 * reach" is played as an ordinary turn). Its Reactions are a separate reactionLock hook; the end-of-turn save another.
 */
export class ConfusionHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  async apply(_ctx: TurnContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const me = fightOf(cid, this.ownerId)?.findParticipant(this.ownerId);
    if (!me || me.isDead()) return;
    const roll = rollDice('1d10');
    me.bonusActionsRemaining = 0;
    if (roll <= 6) me.actionsRemaining = 0;
    if (roll >= 2 && roll <= 6) me.movementRemainingFt = 0;
    emitResources(cid, me);
    const what = roll === 1 ? 'wanders off, taking no action' : roll <= 6 ? 'stands dazed, doing nothing' : roll <= 8 ? 'lashes out at whatever is near' : 'gathers its wits for the turn';
    void postChat(cid, { text: `${me.name} is confused (${roll}): it ${what}.`, senderName: 'Combat', timestamp: Date.now() }, [this.ownerId]);
  }
}
