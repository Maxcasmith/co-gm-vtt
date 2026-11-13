import type { Character, RollModifier, TurnContext } from 'shared';
import { statMod } from 'shared';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';

/**
 * Oath of Devotion 3, Sacred Weapon (2024 PHB): one Melee weapon held, imbued for 10 minutes — its attack rolls add the
 * Charisma modifier (minimum +1), and each hit deals its normal type or Radiant. Pure bookkeeping like
 * ProvokeImmunityHook: the weapon attack paths read it (sacredWeaponLine, sacredDamageType). Gone if she isn't carrying
 * the weapon any more; using the feature again replaces it (one deterministic id).
 */
export class SacredWeaponHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  readonly weaponId: string;

  constructor(props: HookProps & { weaponId: string }) {
    super(props);
    this.weaponId = props.weaponId;
  }

  matches(_ctx: TurnContext): boolean {
    return false;
  }

  apply(): void {}
}

function imbued(engine: StateEngine, char: Character, weaponId: string | undefined): SacredWeaponHook | undefined {
  if (!weaponId || !char.inventory?.some(i => i.id === weaponId)) return undefined;
  return (engine.getHooksOwnedBy(char.id, 'sacredWeapon') as SacredWeaponHook[]).find(h => h instanceof SacredWeaponHook && h.weaponId === weaponId);
}

/** The +Charisma (minimum +1) line on an attack roll with the imbued weapon, if this is it. */
export function sacredWeaponLine(engine: StateEngine, char: Character, weaponId: string | undefined): RollModifier[] {
  return imbued(engine, char, weaponId) ? [{ label: 'Sacred Weapon', value: Math.max(1, statMod(char.stats.cha)) }] : [];
}

/**
 * The imbued weapon's damage type on a hit: Radiant, unless the target shrugs Radiant off and not the weapon's own type.
 * ponytail: RAW the paladin picks per hit — the better of the two is the pick nearly every time.
 */
export function sacredDamageType(engine: StateEngine, char: Character, weaponId: string | undefined, normal: string, resists: (type: string) => boolean): string | undefined {
  if (!imbued(engine, char, weaponId)) return undefined;
  return resists('Radiant') && !resists(normal) ? normal : 'Radiant';
}
