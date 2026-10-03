import type { TurnContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';

/**
 * A leash between a spell's caster and the creature that failed its save (Compelled Duel): the owner can't
 * willingly move to a space more than `tetherFt` from the caster, and the spell ends if the caster ends a turn
 * that far away, makes an attack roll against or casts a spell on an enemy other than the owner, or has an
 * ally damage the owner. Query-only like SpeedModifierHook — runtime/tether.ts asks it at those moments; the
 * stage is only so it has one.
 */
export class TetherHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  readonly casterId: string;
  readonly tetherFt: number;
  readonly endsIfAllyDamages: boolean;
  readonly endsOnCasterTargetsOthers: boolean;

  constructor(props: HookProps & { casterId: string; tetherFt: number; endsIfAllyDamages?: boolean | undefined; endsOnCasterTargetsOthers?: boolean | undefined }) {
    super(props);
    this.casterId = props.casterId;
    this.tetherFt = props.tetherFt;
    this.endsIfAllyDamages = props.endsIfAllyDamages ?? false;
    this.endsOnCasterTargetsOthers = props.endsOnCasterTargetsOthers ?? false;
  }

  matches(_ctx: TurnContext): boolean {
    return false;
  }

  apply(): void {}

  async forceEnd(engine: StateEngine): Promise<void> {
    engine.unregister(this.id);
  }
}
