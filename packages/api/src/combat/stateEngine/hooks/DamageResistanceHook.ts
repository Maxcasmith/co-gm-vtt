import type { DamageContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import { rollDice } from '../../dice.ts';
import { fightOf } from '../../../state.ts';
import type { StateEngine } from '../StateEngine.ts';

/**
 * Multiplies (or flatly reduces) incoming damage of one type — resistance halves (rounded down,
 * 5e RAW), vulnerability doubles, immunity zeroes, reduceFlat subtracts a fresh `1d{reduceDieSize}`
 * each time (the Resistance cantrip's "reduces the total damage taken by 1d4", rerolled per hit
 * same idiom as RollModifierHook's Bless/Bane die). Registered two ways: innate stat-block
 * resistances get one of these per entry at combat start with an endOfCombat duration (see
 * registerStaticDamageModifiers); a spell like Absorb Elements registers one with a real duration
 * and whatever damage type triggered it.
 *
 * `spellName` swaps the gate from damage type to source spell — Shield's "you take no damage from
 * Magic Missile" isn't about Force damage in general, just that one named spell.
 *
 * ponytail: RAW says resistance+vulnerability to the same type cancel out rather than compounding,
 * and multiple resistances to the same type don't stack — this applies each matching hook in
 * sequence instead, which only coincidentally lands on the right number for the single-source case.
 * Fine until a creature has two resistance sources to the same type; worth a dedupe pass then.
 * `oncePerTurn` (the Resistance cantrip): the first matching hit in each turn of the fight is reduced,
 * later ones in that same turn are not. A "turn" is round + whoever's turn it is, read off the live
 * encounter; with no fight running there are no turns and nothing is capped.
 */
const PHYSICAL = ['bludgeoning', 'piercing', 'slashing'];

export class DamageResistanceHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;
  override readonly perType = true;
  private readonly damageType: string | undefined;
  private readonly spellName: string | undefined;
  private readonly mode: 'resistance' | 'vulnerability' | 'immunity' | 'reduceFlat';
  private readonly reduceDieSize: number | undefined;
  private readonly oncePerTurn: boolean;
  /** Spent by the first hit it applies to (Feather Fall: "the spell ends for that creature" once it lands). */
  private readonly consumeOnUse: boolean;
  /** Only a nonmagical weapon hit (DamageContext.nonmagical) — Cursed Blood's werewolf. */
  private readonly nonmagicalOnly: boolean;
  private lastTurnKey: string | undefined;

  constructor(props: HookProps & { damageType?: string | undefined; spellName?: string | undefined; mode: 'resistance' | 'vulnerability' | 'immunity' | 'reduceFlat'; reduceDieSize?: number | undefined; oncePerTurn?: boolean | undefined; consumeOnUse?: boolean | undefined; nonmagicalOnly?: boolean | undefined }) {
    super(props);
    this.damageType = props.damageType;
    this.spellName = props.spellName;
    this.mode = props.mode;
    this.reduceDieSize = props.reduceDieSize;
    this.oncePerTurn = props.oncePerTurn ?? false;
    this.consumeOnUse = props.consumeOnUse ?? false;
    this.nonmagicalOnly = props.nonmagicalOnly ?? false;
  }

  matches(ctx: DamageContext): boolean {
    if (ctx.targetId !== this.ownerId) return false;
    if (this.nonmagicalOnly && !ctx.nonmagical) return false;
    if (this.spellName) return ctx.sourceName === this.spellName;
    // `All` (Warding Bond's "Resistance to all damage"): any damage that has a type.
    return !!ctx.damageType && !!this.damageType && (this.damageType.toLowerCase() === 'all' || ctx.damageType.toLowerCase() === this.damageType.toLowerCase());
  }

  apply(ctx: DamageContext, engine: StateEngine): void {
    if (this.oncePerTurn) {
      const encounter = fightOf(engine.campaignId, this.ownerId);
      const turnKey = encounter?.currentRound ? `${encounter.currentRound.number}:${encounter.currentActor?.id}` : undefined;
      if (turnKey !== undefined) {
        if (turnKey === this.lastTurnKey) return;
        this.lastTurnKey = turnKey;
      }
    }
    // Boon of Irresistible Offense: Bludgeoning, Piercing and Slashing from its holder ignore Resistance (not Immunity).
    if (this.mode === 'resistance' && PHYSICAL.includes(ctx.damageType?.toLowerCase() ?? '') && fightOf(engine.campaignId, ctx.sourceId)?.findParticipant(ctx.sourceId)?.ignoresPhysicalResistance) return;
    const before = ctx.amount;
    if (this.mode === 'immunity') ctx.amount = 0;
    else if (this.mode === 'resistance') ctx.amount = Math.floor(ctx.amount / 2);
    else if (this.mode === 'reduceFlat') ctx.amount = Math.max(0, ctx.amount - rollDice(`1d${this.reduceDieSize ?? 4}`));
    else ctx.amount *= 2;
    const source = this.source.startsWith('innate:') ? 'Innate' : this.source;
    const what = this.spellName ?? this.damageType;
    const label = this.mode === 'reduceFlat' ? `${source} (reduce 1d${this.reduceDieSize ?? 4})` : `${source} (${what ? `${what} ` : ''}${this.mode})`;
    (ctx.resistances ??= []).push({ label, before, after: ctx.amount });
    if (this.consumeOnUse) engine.unregister(this.id);
  }
}
