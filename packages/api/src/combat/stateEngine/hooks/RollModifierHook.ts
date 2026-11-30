import type { TurnContext, RollModifier, AbilityKey } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { rollDice } from '../../dice.ts';

/**
 * Marks its owner adding (Bless) or subtracting (Bane) a die, rerolled fresh every time, to
 * every attack roll and saving throw they make until the spell ends — RAW's "whenever a target
 * makes an attack roll or a saving throw before the spell ends." Pure bookkeeping like
 * SpeedModifierHook: nothing reads `apply()`, callers query it directly via
 * StateEngine.getHooksOwnedBy at every place a d20 gets rolled for an attack or a save
 * (combat:attack, combat:spell:attack, rollSavingThrow) and roll `1d{dieSize}` fresh each time,
 * signed by `sign` — never once at cast time, since the die is randomized per-roll, not fixed
 * for the whole duration.
 *
 * Blade Ward registers the identical class under kind 'rollModifierVsAttacker' instead (see
 * registerSpellHooks' rollModifier case) — same die-and-sign shape, but read the other direction:
 * bladeWardPenalty (combat/runtime/damage.ts) looks it up on the DEFENDER and subtracts from whoever is
 * attacking them, instead of getHooksOwnedBy(attackerId, 'rollModifier') reading the roller's own.
 *
 * Guidance registers it a third way, under kind 'rollModifierCheck' with `skill` set to the
 * caster's cast-time pick — queried by roll:check (socketHandlers/rolls.ts), filtered to hooks
 * whose `skill` matches the one being rolled, since Guidance only bonuses ONE named skill's
 * checks rather than every attack/save the way Bless/Bane do.
 *
 * stage is 'beforeTurn' only so it has *a* stage to sit on — never fires meaningfully off it,
 * same as the other query-only hooks.
 *
 * `consumeOnUse` (Bardic Inspiration's single die, spent on whichever d20 Test it first gets
 * summed into — attack roll, save, or skill check) unregisters the hook the moment
 * rollAndConsumeRollMods below adds it to a roll, same one-shot idiom GrantAdvantageHook/
 * OnHitBonusDamageHook already use. Bless/Bane leave it unset and just keep rerolling every time.
 */
export class RollModifierHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  readonly dieSize: number;
  readonly sign: 1 | -1;
  readonly skill: string | undefined;
  /** Only saves with this ability (Slow). */
  readonly saveAbility: AbilityKey | undefined;
  readonly consumeOnUse: boolean;
  /** A fixed amount instead of a die (Harpy Feather's −1): `dieSize` is then ignored. */
  readonly flat: number | undefined;
  /** A `rollModifierVsAttacker` this attacker's rolls don't get (Sundering Blow's barbarian). */
  readonly exceptAttackerId: string | undefined;

  constructor(props: HookProps & { dieSize: number; sign: 1 | -1; skill?: string | undefined; consumeOnUse?: boolean | undefined; flat?: number | undefined; exceptAttackerId?: string | undefined; saveAbility?: AbilityKey | undefined }) {
    super(props);
    this.exceptAttackerId = props.exceptAttackerId;
    this.flat = props.flat;
    this.dieSize = props.dieSize;
    this.sign = props.sign;
    this.skill = props.skill;
    this.saveAbility = props.saveAbility;
    this.consumeOnUse = props.consumeOnUse ?? false;
  }

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  apply(): void {}
}

/** One hook's die, rolled fresh and labeled for a roll breakdown — "Bless (d4)" +3, "Bane (d4)" -2. */
export function rollModLine(h: RollModifierHook): RollModifier {
  if (h.flat !== undefined) return { label: h.source, value: h.sign * h.flat };
  return { label: `${h.source} (d${h.dieSize})`, value: h.sign * rollDice(`1d${h.dieSize}`) };
}

/**
 * Rolls every hook's die as its own breakdown line and unregisters any that are consumeOnUse —
 * the one routine every query site (combat:attack, combat:spell:attack, rollSavingThrow,
 * rollSkillCheck, roll:check, roll:save) calls instead of each reimplementing the
 * roll+unregister pairing.
 */
export function rollAndConsumeRollMods(engine: StateEngine, hooks: RollModifierHook[]): RollModifier[] {
  return hooks.map(h => {
    const line = rollModLine(h);
    if (h.consumeOnUse) engine.unregister(h.id);
    return line;
  });
}

/** Every die an attack roll by `ownerId` adds or subtracts (Bless, Bane, Bardic Inspiration) — one call for every attacker: a player's weapon or spell attack, a creature's attack, an Opportunity Attack. */
export function attackRollMods(engine: StateEngine, ownerId: string): RollModifier[] {
  return rollAndConsumeRollMods(engine, engine.getHooksOwnedBy(ownerId, 'rollModifier') as RollModifierHook[]);
}

/** Every die added to `ownerId`'s initiative roll (Gift of Alacrity's 1d8), rolled fresh for each roll. */
export function initiativeRollMods(engine: StateEngine, ownerId: string): RollModifier[] {
  return rollAndConsumeRollMods(engine, engine.getHooksOwnedBy(ownerId, 'rollModifierInitiative') as RollModifierHook[]);
}

/** The hit-chance hover's stand-in for attackRollMods + bladeWardPenalty: every die at its average, nothing rolled or used up. */
export function averageAttackDice(engine: StateEngine, attackerId: string, targetId: string): RollModifier[] {
  const hooks = [...engine.getHooksOwnedBy(attackerId, 'rollModifier'), ...engine.getHooksOwnedBy(targetId, 'rollModifierVsAttacker')] as RollModifierHook[];
  return hooks.map(h => ({ label: h.source, value: h.sign * (h.flat ?? (h.dieSize + 1) / 2) }));
}
