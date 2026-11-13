import type { AbilityKey, DamageContext, Scaling } from 'shared';
import { resolveSpellDamageDice } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { rollCritDamage, rollDice } from '@/combat/dice.ts';

/**
 * Adds extra damage whenever its owner (the caster) lands a hit — Hunter's Mark's 1d6 Force
 * (locked to `markedTargetId`, its only target) or Divine Favor's 1d4 Radiant (no
 * markedTargetId — every weapon hit for the buff's duration, regardless of target). Registered
 * on the caster rather than the target, unlike AcModifierHook/RecurringDamageHook, per the
 * "self spec" owner case registerSpellHooks already anticipates.
 *
 * `consumeOnUse` (Zephyr Strike's one-shot 1d8) unregisters after the first hit it boosts,
 * same idea as GrantAdvantageHook's.
 */
export class OnHitBonusDamageHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;
  private readonly markedTargetId: string | undefined;
  private readonly scaling: Scaling | undefined;
  private readonly damageType: string | undefined;
  private readonly casterLevel: number;
  private readonly slotLevel: number;
  private readonly consumeOnUse: boolean;
  private readonly requiresOneHandedMeleeNoOffhand: boolean;
  private readonly requiresSneakAttackConditions: boolean;
  /** Only a weapon attack's damage (Divine Favor, Zephyr Strike) — weapon-hit contexts set isMelee, a spell's never does. */
  private readonly weaponOnly: boolean;
  private readonly requiresAttackAbility: AbilityKey | undefined;
  /** A code-built passive's extra gate on the owner's state (Frenzy: raging and attacking recklessly), checked before it fires or is spent. */
  private readonly requires: ((engine: StateEngine, ctx: DamageContext) => boolean) | undefined;
  private readonly beforeRoll: ((engine: StateEngine, ctx: DamageContext, dice: string) => Promise<string>) | undefined;

  constructor(props: HookProps & {
    markedTargetId?: string | undefined;
    scaling?: Scaling | undefined;
    damageType?: string | undefined;
    casterLevel: number;
    slotLevel: number;
    consumeOnUse?: boolean | undefined;
    /** Dueling Fighting Style: only fires on a Melee weapon hit made one-handed, with no other weapon equipped. */
    requiresOneHandedMeleeNoOffhand?: boolean | undefined;
    /**
     * Sneak Attack (2024 PHB): fires only on a Finesse/Ranged weapon hit that either had
     * Advantage, or had a non-Incapacitated ally within 5ft of the target while the attacker
     * didn't have Disadvantage.
     */
    requiresSneakAttackConditions?: boolean | undefined;
    weaponOnly?: boolean | undefined;
    requiresAttackAbility?: AbilityKey | undefined;
    requires?: ((engine: StateEngine, ctx: DamageContext) => boolean) | undefined;
    /** Asked once it fires, before the dice are rolled: the dice to roll instead (Cunning Strike forgoes some for an effect). */
    beforeRoll?: ((engine: StateEngine, ctx: DamageContext, dice: string) => Promise<string>) | undefined;
  }) {
    super(props);
    this.markedTargetId = props.markedTargetId;
    this.scaling = props.scaling;
    this.damageType = props.damageType;
    this.casterLevel = props.casterLevel;
    this.slotLevel = props.slotLevel;
    this.consumeOnUse = props.consumeOnUse ?? false;
    this.requiresOneHandedMeleeNoOffhand = props.requiresOneHandedMeleeNoOffhand ?? false;
    this.requiresSneakAttackConditions = props.requiresSneakAttackConditions ?? false;
    this.weaponOnly = props.weaponOnly ?? false;
    this.requiresAttackAbility = props.requiresAttackAbility;
    this.requires = props.requires;
    this.beforeRoll = props.beforeRoll;
  }

  matches(ctx: DamageContext): boolean {
    if (ctx.sourceId !== this.ownerId || ctx.missed) return false;
    if (this.markedTargetId !== undefined && ctx.targetId !== this.markedTargetId) return false;
    if (this.weaponOnly && ctx.isMelee === undefined) return false;
    if (this.requiresAttackAbility && ctx.attackAbility !== this.requiresAttackAbility) return false;
    if (this.requiresOneHandedMeleeNoOffhand && !(ctx.isMelee && !ctx.weaponTwoHanded && !ctx.hasOffhandWeapon)) return false;
    if (this.requiresSneakAttackConditions) {
      if (!ctx.isFinesseOrRangedWeapon) return false;
      const hadAdvantage = ctx.attackRollMode === 'advantage';
      const allyHelped = !!ctx.allyAdjacentToTargetNotIncapacitated && ctx.attackRollMode !== 'disadvantage';
      if (!hadAdvantage && !allyHelped) return false;
    }
    return true;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    if (!this.activeNow(engine) || (this.requires && !this.requires(engine, ctx))) return;
    const full = resolveSpellDamageDice(this.scaling, this.casterLevel, this.slotLevel) ?? this.scaling?.base;
    if (!full) return;
    const dice = this.beforeRoll ? await this.beforeRoll(engine, ctx, full) : full;
    // A Critical Hit rolls the extra dice twice too (2024 PHB); the flat part counts once.
    const bonus = ctx.crit && !/^0d/.test(dice) ? rollCritDamage(dice, ctx.crit === 'perkins').total : rollDice(dice);
    ctx.amount += bonus;
    ctx.bonusSources = [...(ctx.bonusSources ?? []), { sourceName: this.source, amount: bonus, damageType: this.damageType }];
    console.log(`[hook] ${ctx.targetName} takes +${bonus} ${this.damageType ?? ''} bonus damage from ${this.source}`.replace('  ', ' '));
    if (this.consumeOnUse) engine.unregister(this.id);
  }
}
