import type { TurnContext, Condition } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { fightOf } from '../../../state.ts';
import { applyCondition, enforceActionLocks } from '../../runtime/statusEffects.ts';
import { compelledWalk } from '../../runtime/forcedMove.ts';
import { dropHeldItems } from '../../../socketHandlers/inventory.ts';
import { postChat } from '../../../partyGroups.ts';

/**
 * An order the owner must follow on its next turn (Command): at the start of that turn it gains `forcedCondition`
 * (Grovel's Prone), drops what it holds, and/or moves toward or away from the caster with its Speed — and then
 * the turn is over: no action, Bonus Action or movement left (Halt is that alone). The lock lasts the one turn
 * (`locksTurn`), read by `restrictionsFor`/`effectiveSpeedFor` like a condition's would be; the spell's own
 * duration hook removes this once the round has passed.
 */
export class ForcedTurnHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  readonly casterId: string;
  private readonly forcedMove: 'towardCaster' | 'awayFromCaster' | undefined;
  private readonly dropsHeld: boolean;
  private readonly forcedCondition: Condition | undefined;
  /** Holds every turn for the hook's duration (Turn Undead), not just the next one (Command). */
  private readonly everyTurn: boolean;
  /** The round whose turn this order was carried out in; undefined until then. */
  private armedRound: number | undefined;

  constructor(props: HookProps & { casterId: string; forcedMove?: 'towardCaster' | 'awayFromCaster' | undefined; dropsHeld?: boolean | undefined; forcedCondition?: Condition | undefined; everyTurn?: boolean | undefined }) {
    super(props);
    this.casterId = props.casterId;
    this.forcedMove = props.forcedMove;
    this.dropsHeld = props.dropsHeld ?? false;
    this.forcedCondition = props.forcedCondition;
    this.everyTurn = props.everyTurn ?? false;
  }

  /** Whether this order is what's ending the owner's turn in `round`. */
  locksTurn(round: number | undefined): boolean {
    return this.armedRound !== undefined && this.armedRound === round;
  }

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  async apply(ctx: TurnContext, engine: StateEngine): Promise<void> {
    if (this.armedRound !== undefined && (!this.everyTurn || ctx.round === this.armedRound)) {
      if (!this.everyTurn && ctx.round > this.armedRound) engine.unregister(this.id);
      return;
    }
    const cid = engine.campaignId;
    const mover = fightOf(cid, this.ownerId)?.findParticipant(this.ownerId);
    if (!mover || mover.isDead()) return;
    if (this.forcedCondition) await applyCondition(cid, this.ownerId, this.forcedCondition, this.casterId);
    if (this.dropsHeld) {
      const dropped = mover.isPlayer ? await dropHeldItems(cid, this.ownerId) : [];
      void postChat(cid, { text: `${mover.name} drops ${dropped.length ? dropped.join(' and ') : 'whatever it was holding'}.`, senderName: 'System', timestamp: Date.now() }, [this.ownerId]);
    }
    if (this.forcedMove) await compelledWalk(cid, mover, this.casterId, this.forcedMove === 'towardCaster' ? 'toward' : 'away');
    // Only now does the turn end: the walk above needed the Speed the lock takes away.
    this.armedRound = ctx.round;
    await enforceActionLocks(cid, this.ownerId);
  }
}
