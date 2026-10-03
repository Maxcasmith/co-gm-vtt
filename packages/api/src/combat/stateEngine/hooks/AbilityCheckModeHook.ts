import type { AbilityKey, TurnContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';

/**
 * Disadvantage (or Advantage) on ability checks made with one ability, chosen at cast time (Hex). Query-only like
 * SpeedModifierHook: `hookCheckModeSources` (attackModeSources.ts) reads it when a check is rolled, for the owner
 * whoever asked for the roll — a fight, exploration, a contest.
 */
export class AbilityCheckModeHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  readonly ability: AbilityKey;
  readonly sign: 1 | -1;

  constructor(props: HookProps & { ability: AbilityKey; sign: 1 | -1 }) {
    super(props);
    this.ability = props.ability;
    this.sign = props.sign;
  }

  matches(_ctx: TurnContext): boolean {
    return false;
  }

  apply(): void {}
}
