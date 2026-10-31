import { RUNES, isWeapon, type DamageContext } from 'shared';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { getCharacter } from '@/storage.ts';
import { rollDice } from '@/combat/dice.ts';

/**
 * Runes (shared/types/runes.ts): every rune set in the weapon that landed the hit adds its own dice — a Fire Rune's
 * 1d4 fire — each itemized in bonusSources. Read off `weaponId`, which only a weapon hit sets, so a staff's runes never
 * ride its spells, and a Graze (missed) gets none. Priority 10 runs it ahead of resistance (0), like the wand core's.
 */
export class RuneDamageHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;

  constructor(props: HookProps) {
    super({ priority: 10, ...props });
  }

  matches(ctx: DamageContext): boolean {
    return ctx.sourceId === this.ownerId && !!ctx.weaponId && !ctx.missed;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const weapon = (await getCharacter(engine.campaignId, this.ownerId))?.inventory?.find(i => i.id === ctx.weaponId);
    if (!weapon || !isWeapon(weapon)) return;
    for (const key of weapon.runes ?? []) {
      const rune = RUNES[key];
      const bonus = rollDice(rune.damage);
      ctx.amount += bonus;
      ctx.bonusSources = [...(ctx.bonusSources ?? []), { sourceName: rune.name, amount: bonus, damageType: rune.damageType }];
    }
  }
}
