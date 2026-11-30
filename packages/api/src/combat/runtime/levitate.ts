// Held in the air by a spell (2024 Levitate, hook `levitate`): the creature rises `heightFt` when the hook is laid
// (registerSpellHooks) and, when the spell ends (breakConcentration → forceEnd), floats gently back down — no fall damage.
// Its Speed 0 is a separate speedModifier hook in the spell's list.
import type { TurnContext } from 'shared';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { applyElevationChange } from '@/combat/runtime/movement.ts';

export class LevitateHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  /** Reverse Gravity: it falls when the spell ends. */
  falls = false;
  matches(_ctx: TurnContext): boolean { return false; }
  apply(): void {}

  /** The spell ends: down it floats. */
  async forceEnd(engine: StateEngine): Promise<void> {
    engine.unregister(this.id);
    await applyElevationChange(engine.campaignId, this.ownerId, 0, { gently: !this.falls });
  }
}

/** Lays the hook and lifts its owner. */
export async function levitate(engine: StateEngine, props: HookProps, heightFt: number, falls = false): Promise<void> {
  const hook = new LevitateHook(props);
  hook.falls = falls;
  engine.register(hook);
  await applyElevationChange(engine.campaignId, props.ownerId, heightFt, { gently: true });
}
