import type { DamageContext, DeathContext, TurnContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';

/**
 * A boss setback's triggers (combat/setbackCommands.ts): each time one fires, it hands the other party to `onFire` — the
 * hero it hit or who hit it, or whose turn it is — and the command's effect runs. The effect itself is the
 * interpreter's; these only say when. Owned by the boss, so they go when it dies or the fight ends.
 */
type Fire = (otherId: string | undefined) => Promise<void>;

/** "on_hit" — its owner damaged someone; "on_hit_taken" — someone damaged its owner. A setback's own damage never
 * triggers one (its bonus damage would set off its own on-hit again, forever). */
export class SetbackOnDamageHook extends Hook<'afterDamage'> {
  readonly stage = 'afterDamage' as const;
  private readonly mode: 'on_hit' | 'on_hit_taken';
  private readonly onFire: Fire;
  private readonly ownDamage: (sourceName: string) => boolean;

  constructor(props: HookProps & { mode: 'on_hit' | 'on_hit_taken'; onFire: Fire; ownDamage: (sourceName: string) => boolean }) {
    super(props);
    this.mode = props.mode;
    this.onFire = props.onFire;
    this.ownDamage = props.ownDamage;
  }

  matches(ctx: DamageContext): boolean {
    if (ctx.amount <= 0 || ctx.sourceId === ctx.targetId || this.ownDamage(ctx.sourceName)) return false;
    return this.mode === 'on_hit' ? ctx.sourceId === this.ownerId : ctx.targetId === this.ownerId;
  }

  async apply(ctx: DamageContext): Promise<void> {
    await this.onFire(this.mode === 'on_hit' ? ctx.targetId : ctx.sourceId);
  }
}

/** "start_of_turn" — its owner's turn begins; "party_turn" — a hero's turn begins. */
export class SetbackOnTurnHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  private readonly mode: 'start_of_turn' | 'party_turn';
  private readonly onFire: Fire;

  constructor(props: HookProps & { mode: 'start_of_turn' | 'party_turn'; onFire: Fire }) {
    super(props);
    this.mode = props.mode;
    this.onFire = props.onFire;
  }

  matches(ctx: TurnContext): boolean {
    return this.mode === 'start_of_turn' ? ctx.participantId === this.ownerId : ctx.isPlayer;
  }

  async apply(ctx: TurnContext): Promise<void> {
    await this.onFire(this.mode === 'party_turn' ? ctx.participantId : undefined);
  }
}

/** A setback's change to its room ends when the boss dies (combat/setbackCommands.ts changeRoom). */
export class SetbackOnDeathHook extends Hook<'onKill'> {
  readonly stage = 'onKill' as const;
  private readonly onDeath: () => void;

  constructor(props: HookProps & { onDeath: () => void }) {
    super(props);
    this.onDeath = props.onDeath;
  }

  matches(ctx: DeathContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  async apply(): Promise<void> {
    this.onDeath();
  }
}
