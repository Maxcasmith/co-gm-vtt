import type { TurnContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';

/**
 * Remembers that `casterId` has cast the spell named by `source` on its owner (Friends: "if you
 * have cast this spell on it within the past 24 hours"). Query-only like SanctuaryWardHook; the
 * save branch of combat:spell:cast asks, and a gameTime expiry hook removes it when the window passes.
 */
export class CastMarkerHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  readonly casterId: string;

  constructor(props: HookProps & { casterId: string }) {
    super(props);
    this.casterId = props.casterId;
  }

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  apply(): void {}
}
