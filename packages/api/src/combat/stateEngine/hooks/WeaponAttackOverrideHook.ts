import type { TurnContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';

/**
 * Shillelagh — while active, its owner's melee attacks with the one weapon it was cast on use their
 * spellcasting ability modifier instead of Strength/Dexterity for both the attack and damage rolls,
 * the weapon's damage die is replaced with `damageDie` (the d8→d10→d12→2d6 progression, resolved once
 * at cast time like any frozen-at-cast value), and the damage may be `damageType` (Force) instead of
 * the weapon's own. Pure bookkeeping like RollModifierHook: nothing reads `apply()`, combat:attack
 * asks `appliesTo` via getHooksOwnedBy before computing its own stat bonus.
 *
 * It ends when the owner lets go of that weapon or casts the spell
 * again (registerSpellHooks replaces by source).
 */
export class WeaponAttackOverrideHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  readonly damageDie: string | undefined;
  readonly weaponId: string | undefined;
  readonly damageType: string | undefined;

  constructor(props: HookProps & { damageDie?: string | undefined; weaponId?: string | undefined; damageType?: string | undefined }) {
    super(props);
    this.damageDie = props.damageDie;
    this.weaponId = props.weaponId;
    this.damageType = props.damageType;
  }

  /** Whether this attack is one the spell changes: the imbued weapon, used in melee. */
  appliesTo(weapon: { id: string; range: number }): boolean {
    return (!this.weaponId || this.weaponId === weapon.id) && weapon.range <= 10;
  }

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  apply(): void {}
}
