import type { DamageContext, Scaling } from 'shared';
import { resolveSpellDamageDice } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { fightOf } from '../../../state.ts';
import { rollDice } from '../../dice.ts';
import { applyDamageToCreature } from '../../runtime/damage.ts';

/**
 * Damages whoever just hit its owner with a melee attack roll — Armor of Agathys' cold damage back at a melee
 * attacker. Automatic (no reaction spent, no player choice), unlike RetaliationOfferHook — sibling to
 * RecurringDamageHook but triggered by being hit rather than by the owner's turn starting. Its dice come
 * from the slot the spell was cast with (5 per level above 1).
 *
 * "The spell ends early if you have no Temporary Hit Points": the hook watches every hit on its owner, and
 * once temp HP has run out it goes. A hit that drains the last of it still retaliates (the owner had temp HP
 * when it landed); a later one doesn't.
 */
export class RetaliationDamageHook extends Hook<'afterDamage'> {
  readonly stage = 'afterDamage' as const;
  private readonly scaling: Scaling | undefined;
  private readonly damageType: string | undefined;
  private readonly casterLevel: number;
  private readonly slotLevel: number;
  /** Whether the owner still had temp HP when the previous hit resolved — i.e. when this one landed. */
  private hadTempHp = true;
  /** Fire Shield: no temp HP needed, it lasts its duration. */
  private readonly ignoresTempHp: boolean;

  constructor(props: HookProps & { scaling?: Scaling | undefined; damageType?: string | undefined; casterLevel?: number | undefined; slotLevel?: number | undefined; ignoresTempHp?: boolean | undefined }) {
    super(props);
    this.ignoresTempHp = props.ignoresTempHp ?? false;
    this.scaling = props.scaling;
    this.damageType = props.damageType;
    this.casterLevel = props.casterLevel ?? 1;
    this.slotLevel = props.slotLevel ?? 1;
  }

  matches(ctx: DamageContext): boolean {
    return ctx.targetId === this.ownerId && ctx.amount > 0 && ctx.sourceId !== this.ownerId;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const dice = resolveSpellDamageDice(this.scaling, this.casterLevel, this.slotLevel) ?? this.scaling?.base;
    const attacker = fightOf(cid, ctx.sourceId)?.findParticipant(ctx.sourceId);
    if ((this.ignoresTempHp || this.hadTempHp) && ctx.isMelee && dice && attacker && !attacker.isPlayer && !attacker.isDead()) {
      const amount = rollDice(dice);
      console.log(`[hook] ${attacker.name} takes ${amount} ${this.damageType ?? ''} retaliation from ${this.source}`.replace('  ', ' '));
      await applyDamageToCreature(cid, attacker.id, amount, { sourceId: this.ownerId, damageType: this.damageType, via: 'spell' });
    }

    if (this.ignoresTempHp) return;
    const owner = fightOf(cid, this.ownerId)?.findParticipant(this.ownerId);
    this.hadTempHp = !!owner && owner.tempHp > 0;
    if (!this.hadTempHp) engine.unregister(this.id);
  }
}
