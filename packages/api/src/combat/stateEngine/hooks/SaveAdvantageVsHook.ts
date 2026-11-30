import type { Condition } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';

/**
 * Advantage on its owner's saving throws to avoid or end these conditions (Protection from Poison: Poisoned). Query-only,
 * like ConditionImmunityHook: hookSaveModeSources (attackModeSources.ts) reads it with the save's `againstConditions`.
 */
export class SaveAdvantageVsHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  readonly conditions: Condition[];

  constructor(props: HookProps & { conditions: Condition[] }) {
    super(props);
    this.conditions = props.conditions;
  }

  matches(): boolean { return false; }
  apply(): void {}
}
