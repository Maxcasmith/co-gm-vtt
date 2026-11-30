import { Hook, type HookProps } from '../Hook.ts';

/**
 * Who can see whom through Invisible, read by canSeeSubject (runtime/invisibility.ts). Query-only.
 * - kind 'seesInvisible': its owner sees Invisible creatures as if visible (See Invisibility).
 * - kind 'revealedTo': its owner can't hide from `casterId` — Invisible does nothing against them (Mind Spike).
 */
export class SightHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  readonly casterId: string;

  constructor(props: HookProps & { casterId: string }) {
    super(props);
    this.casterId = props.casterId;
  }

  matches(): boolean { return false; }
  apply(): void {}
}
