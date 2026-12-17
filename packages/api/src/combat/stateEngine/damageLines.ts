import type { DamageContext } from 'shared';
import type { Hook } from './Hook.ts';
import type { StateEngine } from './StateEngine.ts';
import { rollCritDamage, rollDice } from '@/combat/dice.ts';

// A hit that deals more than one type of damage (a creature attack's `extra`) is still one hit: one trigger of each damage
// stage, its types in DamageContext.lines. A hook that turns on the type (resistance, a ward) sees each line on its own
// (Hook.perType); every other hook sees the whole hit once (a Reaction that halves it, a flat cut, a death ward).

type Line = NonNullable<DamageContext['lines']>[number];

/** The other types a hit deals, rolled: a Critical Hit rolls their dice twice too. */
export const rollExtra = (extra: { damage: string; damageType: string }[] | undefined, crit: boolean, perkins: boolean) =>
  (extra ?? []).map(e => ({ damageType: e.damageType, formula: e.damage, ...(crit ? (({ total, critRolls }) => ({ roll: total, critRolls }))(rollCritDamage(e.damage, perkins)) : { roll: rollDice(e.damage) }) }));

/** A hit's amount and lines for its DamageContext: its own roll and type first. One type needs no lines. */
export function hitDamage(roll: number, damageType: string | undefined, extra: { damageType: string; roll: number }[]): Pick<DamageContext, 'amount' | 'lines'> {
  if (!extra.length) return { amount: roll };
  return { amount: extra.reduce((t, e) => t + e.roll, roll), lines: [{ amount: roll, damageType }, ...extra.map(e => ({ amount: e.roll, damageType: e.damageType }))] };
}

/** A change to the whole hit, shared out: more goes on its own damage, less comes off every type in step. */
function spread(lines: Line[], before: number, after: number): void {
  if (after === before) return;
  const [own, ...rest] = lines as [Line, ...Line[]];
  if (after > before) { own.amount += after - before; return; }
  for (const l of rest) l.amount = Math.floor((l.amount * Math.max(0, after)) / before);
  own.amount = Math.max(0, after) - rest.reduce((t, l) => t + l.amount, 0);
}

/** Runs one hook on a hit of several types. `ctx.amount` is the whole hit before and after; true when it fired. */
export async function runOnLines(hook: Hook<'beforeDamage' | 'afterDamage'>, ctx: DamageContext, engine: StateEngine): Promise<boolean> {
  const lines = ctx.lines!;
  if (!hook.perType) {
    if (!hook.matches(ctx)) return false;
    const before = ctx.amount;
    try { await hook.apply(ctx, engine); } finally { spread(lines, before, ctx.amount); }
    return true;
  }
  const own = ctx.damageType;
  let fired = false;
  try {
    for (const line of lines) {
      if (!engine.has(hook.id)) break; // spent by the type before
      ctx.amount = line.amount;
      ctx.damageType = line.damageType;
      if (!hook.matches(ctx)) continue;
      fired = true;
      await hook.apply(ctx, engine);
      line.amount = ctx.amount;
    }
  } finally {
    ctx.damageType = own;
    ctx.amount = lines.reduce((t, l) => t + l.amount, 0);
  }
  return fired;
}
