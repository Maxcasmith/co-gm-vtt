import { crystalDcPenalty, spellcastingAbilityFor, statMod, wandCoreSpellBonus, type AbilityKey, type Character, type TurnContext } from 'shared';
import { findSpell } from '@/routes/spells.ts';
import { Hook, type HookProps } from '../Hook.ts';
import { scrollCastFor } from '@/combat/runtime/scrollCasts.ts';
import type { StateEngine } from '../StateEngine.ts';

/**
 * A flat bonus to its owner's OWN spell save DC while registered — Innate Sorcery's +1. DCs don't
 * flow through a HookStage context, so this is query-only bookkeeping like
 * RollModifierHook/SpeedModifierHook: nothing reads `apply()`, spellSaveDc below sums it in.
 *
 * stage is 'beforeTurn' only so it has *a* stage to sit on, same reason RollModifierHook does.
 */
export class DcModifierHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  readonly value: number;

  constructor(props: HookProps & { value: number }) {
    super(props);
    this.value = props.value;
  }

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  apply(): void {}
}

export function dcBonusFor(engine: StateEngine, casterId: string): number {
  return (engine.getHooksOwnedBy(casterId, 'dcModifier') as DcModifierHook[]).reduce((sum, h) => sum + h.value, 0);
}

/** The caster's save DC for this spell: 8 + PB + spellcasting modifier, plus DC hooks (Innate Sorcery) and the held wand's core.
 * `ability` overrides the spellcasting ability (Breath Weapon uses Con). Read off a Spell Scroll, the scroll's own DC. */
export function spellSaveDc(engine: StateEngine, char: Character, spellName: string, ability: AbilityKey = spellcastingAbilityFor(char, spellName)): number {
  const scroll = scrollCastFor(char.id, spellName);
  if (scroll) return scroll.dc;
  return 8 + (char.proficiencyBonus ?? 2) + statMod(char.stats[ability]) + dcBonusFor(engine, char.id) + wandCoreSpellBonus(char, findSpell(spellName)?.school) - crystalDcPenalty(char);
}
