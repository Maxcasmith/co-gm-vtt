import type { AttackContext, CreatureType } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';

/**
 * Marks its owner as imposing disadvantage on attack rolls made against them by a specific set
 * of creature types (Protection from Evil and Good). Mirror of GrantAdvantageHook: the d20 is
 * already rolled by the time beforeAttackRoll's trigger() chain runs, so this isn't what applies
 * the disadvantage — the roll-call site queries StateEngine.getHooksOwnedBy directly before
 * rolling and reads creatureTypes off the matching hook(s) itself. apply() is bookkeeping only.
 */
export class AttackerDisadvantageHook extends Hook<'beforeAttackRoll'> {
  readonly stage = 'beforeAttackRoll' as const;
  /** Empty: every attacker (Blur). */
  readonly creatureTypes: CreatureType[];
  /** An attacker that perceives the owner with one of these senses, in range, is immune (Blur: Blindsight, Truesight). */
  readonly exceptSenses: string[];

  constructor(props: HookProps & { creatureTypes: CreatureType[]; exceptSenses?: string[] | undefined }) {
    super(props);
    this.creatureTypes = props.creatureTypes;
    this.exceptSenses = props.exceptSenses ?? [];
  }

  /** Whether an attacker of this type, with these senses at this distance (ft), attacks with Disadvantage. */
  appliesTo(attackerType: CreatureType, senses: { kind: string; rangeFt: number }[] = [], distanceFt?: number): boolean {
    if (this.creatureTypes.length && !this.creatureTypes.includes(attackerType)) return false;
    return !senses.some(s => this.exceptSenses.includes(s.kind) && (distanceFt === undefined || distanceFt <= s.rangeFt));
  }

  matches(ctx: AttackContext): boolean {
    return ctx.targetId === this.ownerId;
  }

  apply(): void {}
}
