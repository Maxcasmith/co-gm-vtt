import type { TurnContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';

/**
 * Marks its owner as currently shedding light (Light, Dancing Lights, Starry Wisp) — pure
 * bookkeeping like IllusionTagHook, nothing reads `apply()`. Found via
 * engine.getHooksByKind('illuminationSource') by recomputeLightSources (combat/runtime/environment.ts),
 * which writes each owner's `radiusFt` into the dungeon's per-token `lightSources` — the same
 * hard-cutoff, wall-blocked radius an equipped torch gets, so the light follows its bearer.
 */
export class IlluminationSourceHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  readonly radiusFt: number;

  constructor(props: HookProps & { radiusFt: number }) {
    super(props);
    this.radiusFt = props.radiusFt;
  }

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  apply(): void {}
}
