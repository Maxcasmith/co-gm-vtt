import type { RoundContext, TurnContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';

/**
 * A boss's legendary actions and lair (combat/legendary.ts): these only say when — the choice and what it does are the
 * module's. Owned by the boss, so they go when it dies or the fight ends.
 */
type Fire = () => Promise<void>;

/** The end of any other creature's turn: the boss may spend a legendary action point. */
export class LegendaryActionHook extends Hook<'afterTurn'> {
  readonly stage = 'afterTurn' as const;
  private readonly onFire: Fire;

  constructor(props: HookProps & { onFire: Fire }) {
    super(props);
    this.onFire = props.onFire;
  }

  matches(ctx: TurnContext): boolean {
    return ctx.participantId !== this.ownerId;
  }

  async apply(): Promise<void> {
    await this.onFire();
  }
}

/** The top of each round: its room acts. */
export class LairActionHook extends Hook<'beforeRound'> {
  readonly stage = 'beforeRound' as const;
  private readonly onFire: Fire;

  constructor(props: HookProps & { onFire: Fire }) {
    super(props);
    this.onFire = props.onFire;
  }

  matches(_ctx: RoundContext): boolean {
    return true;
  }

  async apply(): Promise<void> {
    await this.onFire();
  }
}
