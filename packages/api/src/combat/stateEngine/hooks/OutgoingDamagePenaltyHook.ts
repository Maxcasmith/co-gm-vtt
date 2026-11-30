import type { DamageContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import { rollDice } from '../../dice.ts';

/** Its owner subtracts 1d{dieSize} from every damage roll it makes (2024 Ray of Enfeeblement), rolled fresh each time, never below 0. */
export class OutgoingDamagePenaltyHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;
  readonly dieSize: number;
  /** Reduce: only its weapon hits (a weapon-hit context sets isMelee), never taken below 1. */
  readonly weaponHitsOnly: boolean;

  constructor(props: HookProps & { dieSize: number; weaponHitsOnly?: boolean | undefined }) {
    super({ priority: 5, ...props });
    this.dieSize = props.dieSize;
    this.weaponHitsOnly = props.weaponHitsOnly ?? false;
  }

  matches(ctx: DamageContext): boolean {
    return ctx.sourceId === this.ownerId && ctx.amount > 0 && (!this.weaponHitsOnly || ctx.isMelee !== undefined);
  }

  apply(ctx: DamageContext): void {
    const before = ctx.amount;
    ctx.amount = Math.max(this.weaponHitsOnly ? 1 : 0, ctx.amount - rollDice(`1d${this.dieSize}`));
    (ctx.resistances ??= []).push({ label: `${this.source} (-1d${this.dieSize})`, before, after: ctx.amount });
  }
}
