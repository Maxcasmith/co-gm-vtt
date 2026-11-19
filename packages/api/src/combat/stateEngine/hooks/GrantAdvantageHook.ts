import type { AttackContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { io, playerSocketIds } from '../../../state.ts';
import { canSee, withinFt } from '../../runtime/proximity.ts';
import { OnHitBonusDamageHook } from './OnHitBonusDamageHook.ts';

/**
 * Marks its owner as granting advantage — normally to attacks made AGAINST them (Faerie Fire's
 * outline, Guiding Bolt's guiding light). `self:true` flips it to attacks made BY them instead
 * (Zephyr Strike's "give yourself advantage on one attack") — registered under a different kind
 * (see registerSpellHooks) so the query site knows which one it's asking about.
 *
 * The d20 is already rolled by the time beforeAttackRoll's trigger() chain runs (advantage has
 * to change *which* die gets rolled, not adjust a result after the fact), so this hook isn't
 * what grants the advantage — StateEngine.hasHookOwnedBy is checked directly before the roll in
 * combat.ts, against targetId for the normal case or attackerId for `self`. This hook's job is
 * bookkeeping: log the hit, consume itself for one-shot grants (Guiding Bolt, Zephyr Strike),
 * and — `self` only — fire the attack's tied speed bonus (Zephyr Strike's "+30ft, hit or miss")
 * straight to the owner's own socket, since movement is client-owned and this has to land
 * immediately, not wait for the owner's next emitTurn.
 */
export class GrantAdvantageHook extends Hook<'beforeAttackRoll'> {
  readonly stage = 'beforeAttackRoll' as const;
  private readonly consumeOnUse: boolean;
  private readonly self: boolean;
  private readonly speedBonusOnUseFt: number | undefined;
  /** Only a weapon attack roll uses (and spends) this — Frostbite. */
  private readonly weaponOnly: boolean;
  /** Compelled Duel: a Disadvantage that doesn't apply to attacks against this creature (the caster). */
  private readonly exceptTargetId: string | undefined;
  /** Vex: an Advantage on attacks against this one creature only. */
  private readonly onlyTargetId: string | undefined;
  /** Silvery Barbs: the Advantage is for the next attack roll, ability check or saving throw — whichever the owner makes first. */
  readonly anyD20Test: boolean;
  /** Beast Bond: the owner's attacks have the Advantage only against a creature this close to the caster, and only while the two can see each other. */
  private readonly nearCasterFt: number | undefined;
  private readonly casterId: string | undefined;
  /** Faerie Fire: the owner can't benefit from Invisible while this holds (see runtime/invisibility.ts). */
  readonly outlines: boolean;
  /** Precise Hunter: the Advantage is only against the creature the owner's Hunter's Mark is on. */
  private readonly huntersMarkOnly: boolean;

  constructor(props: HookProps & { consumeOnUse?: boolean | undefined; self?: boolean | undefined; speedBonusOnUseFt?: number | undefined; weaponOnly?: boolean | undefined; exceptTargetId?: string | undefined; onlyTargetId?: string | undefined; anyD20Test?: boolean | undefined; nearCasterFt?: number | undefined; casterId?: string | undefined; outlines?: boolean | undefined; huntersMarkOnly?: boolean | undefined }) {
    super(props);
    this.huntersMarkOnly = props.huntersMarkOnly ?? false;
    this.nearCasterFt = props.nearCasterFt;
    this.outlines = props.outlines ?? false;
    this.casterId = props.casterId;
    this.exceptTargetId = props.exceptTargetId;
    this.onlyTargetId = props.onlyTargetId;
    this.anyD20Test = props.anyD20Test ?? false;
    this.consumeOnUse = props.consumeOnUse ?? false;
    this.self = props.self ?? false;
    this.speedBonusOnUseFt = props.speedBonusOnUseFt;
    this.weaponOnly = props.weaponOnly ?? false;
  }

  /** Whether this hook counts for an attack against `targetId` (a Disadvantage that spares one creature does not). */
  appliesAgainst(targetId: string, engine: StateEngine): boolean {
    if (this.exceptTargetId === targetId) return false;
    if (this.onlyTargetId !== undefined && this.onlyTargetId !== targetId) return false;
    if (this.huntersMarkOnly && !engine.getHooksOwnedBy(this.ownerId, 'onHitBonusDamage').some(h => h instanceof OnHitBonusDamageHook && h.source === "Hunter's Mark" && h.markedTargetId === targetId && h.activeNow(engine))) return false;
    if (this.nearCasterFt === undefined || !this.casterId) return true;
    const cid = engine.campaignId;
    return withinFt(cid, this.casterId, targetId, this.nearCasterFt) && canSee(cid, this.ownerId, this.casterId);
  }

  matches(ctx: AttackContext): boolean {
    if (this.weaponOnly && ctx.attackKind === 'spell') return false;
    if (this.exceptTargetId === ctx.targetId) return false;
    if (this.onlyTargetId !== undefined && this.onlyTargetId !== ctx.targetId) return false;
    return this.self ? ctx.attackerId === this.ownerId : ctx.targetId === this.ownerId;
  }

  apply(ctx: AttackContext, engine: StateEngine): void {
    if (!this.activeNow(engine) || !this.appliesAgainst(ctx.targetId, engine)) return;
    console.log(`[hook] ${ctx.attackerName} attacks ${ctx.targetName} with advantage from ${this.source}`);
    if (this.speedBonusOnUseFt) {
      const sid = playerSocketIds.get(this.ownerId);
      if (sid) io.to(sid).emit('movement:granted', { ft: this.speedBonusOnUseFt });
    }
    if (this.consumeOnUse) engine.unregister(this.id);
  }
}
