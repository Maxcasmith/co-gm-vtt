import type { DamageContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { fightOf } from '@/state.ts';

/**
 * Protection from death (Death Ward): the first damage that would drop its owner to 0 Hit Points leaves it at 1 instead, and
 * the ward is spent. Runs after resistances (low priority), so it reads the damage that would really land.
 */
export class DeathWardHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;

  constructor(props: HookProps) {
    super({ priority: -10, ...props });
  }

  matches(ctx: DamageContext): boolean {
    return ctx.targetId === this.ownerId && ctx.amount > 0;
  }

  apply(ctx: DamageContext, engine: StateEngine): void {
    const me = fightOf(engine.campaignId, this.ownerId)?.findParticipant(this.ownerId);
    if (!me || me.currentHp <= 0) return;
    const buffer = me.currentHp + (me.tempHp ?? 0);
    if (ctx.amount < buffer) return;
    ctx.amount = buffer - 1;
    engine.unregisterBySource(this.ownerId, this.source);
  }
}
