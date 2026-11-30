import type { DamageContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { fightOf } from '../../../state.ts';
import { feetApart } from '../../runtime/proximity.ts';

/**
 * A bond (2024 Warding Bond): each time its owner takes damage, its caster takes the same amount. The spell ends if the
 * caster drops to 0 Hit Points or the two are more than `rangeFt` apart — this hook ends it when it sees either, and
 * runtime/bond.ts sweeps the distance after moves and at turn ends. Ending it takes every hook of the spell off the owner
 * (endSpellEarly: the AC, saves and Resistance it gave).
 */
export class ShareDamageHook extends Hook<'afterDamage'> {
  readonly stage = 'afterDamage' as const;
  readonly casterId: string;
  readonly rangeFt: number;

  constructor(props: HookProps & { casterId: string; rangeFt: number }) {
    super(props);
    this.casterId = props.casterId;
    this.rangeFt = props.rangeFt;
  }

  matches(ctx: DamageContext): boolean {
    return ctx.amount > 0 && (ctx.targetId === this.ownerId || ctx.targetId === this.casterId);
  }

  /** Whether the bond no longer holds: the caster is at 0 HP, or the pair are farther apart than its range. */
  broken(engine: StateEngine): boolean {
    const caster = fightOf(engine.campaignId, this.casterId)?.findParticipant(this.casterId);
    if (caster?.isDown()) return true;
    const apart = feetApart(engine.campaignId, this.ownerId, this.casterId);
    return apart !== undefined && apart > this.rangeFt;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const { endSpellEarly } = await import('../../runtime/spellEnd.ts'); // lazy: spellEnd → concentration → hooks
    if (this.broken(engine)) { await endSpellEarly(engine.campaignId, this); return; }
    if (ctx.targetId !== this.ownerId) return; // the caster's own damage only matters for the 0 HP check above
    const caster = fightOf(engine.campaignId, this.casterId)?.findParticipant(this.casterId);
    if (!caster) return; // shortcut: out of a fight nobody is hurt through the bond; upgrade if out-of-fight damage should pass
    const { dealDamage } = await import('../../ai/executor.ts');
    await dealDamage(engine.campaignId, ctx.targetId, this.source, caster, ctx.amount, undefined); // untyped: no resistance of hers applies
    if (caster.isDown()) await endSpellEarly(engine.campaignId, this);
  }

  async forceEnd(engine: StateEngine): Promise<void> {
    engine.unregister(this.id);
  }
}
