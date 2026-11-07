import { RUNES, equippedArmor, type DamageContext } from 'shared';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { getCharacter } from '@/storage.ts';
import { rollDice } from '@/combat/dice.ts';

/**
 * Wards (defensive runes, shared/types/runes.ts): every ward set in the armor or shield its owner wears cuts its own dice
 * — a Fire Ward's 1d4 — off any damage of its type they take, hit or not, each itemized in `resistances`. Reads what is
 * worn at the moment, so a swap mid-fight counts. Priority 5: after the attacker's riders (runes, 10), before
 * resistance (0) — 2024 PHB applies flat reductions before resistance.
 */
export class WardHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;

  constructor(props: HookProps) {
    super({ priority: 5, ...props });
  }

  matches(ctx: DamageContext): boolean {
    return ctx.targetId === this.ownerId && !!ctx.damageType && ctx.amount > 0;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const char = await getCharacter(engine.campaignId, this.ownerId);
    if (!char) return;
    const type = ctx.damageType!.toLowerCase(); // matches() checked it
    for (const key of equippedArmor(char).flatMap(a => a.runes ?? [])) {
      const ward = RUNES[key];
      if (ward.tag !== 'defensive' || ward.damageType.toLowerCase() !== type || ctx.amount <= 0) continue;
      const before = ctx.amount;
      ctx.amount = Math.max(0, ctx.amount - rollDice(ward.damage));
      (ctx.resistances ??= []).push({ label: `${ward.name} (reduce ${ward.damage})`, before, after: ctx.amount });
    }
  }
}
