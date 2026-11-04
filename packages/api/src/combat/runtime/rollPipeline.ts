import type { AttackContext, RollBreakdown, RollContext } from 'shared';
import { getStateEngine } from '../../state.ts';
import { keptDie, reconcile } from '../dice.ts';

type RollSubject = Pick<RollContext, 'rollerId' | 'rollerName' | 'kind' | 'label' | 'skill' | 'ability'> & { dcs?: readonly number[] | undefined };

/** total = d20 + bonus + every extra — what each stage's hooks may have changed. */
function rederive(ctx: RollContext): void {
  ctx.total = ctx.d20 + ctx.bonus + ctx.extras.reduce((sum, e) => sum + e.value, 0);
}

/**
 * One d20 roll through the generic roll stages (shared combat-hooks.ts): beforeRoll → the roll → afterRoll →
 * onRollResolved, then `log` — the one place the roll's outcome is told. A hook's extras (Tactical Mind's 1d10) are
 * folded into the returned breakdown as labelled modifiers, so every reader of the roll sees the final number.
 * In or out of a fight: every campaign has a StateEngine.
 */
export async function runRoll(
  cid: string, subject: RollSubject, roll: () => RollBreakdown,
  log?: (ctx: RollContext, breakdown: RollBreakdown) => Promise<void>,
): Promise<{ ctx: RollContext; breakdown: RollBreakdown }> {
  const engine = getStateEngine(cid);
  const ctx: RollContext = { ...subject, dcs: [...(subject.dcs ?? [])].sort((a, b) => a - b), d20: 0, bonus: 0, extras: [], total: 0 };
  await engine.trigger('beforeRoll', ctx);
  const before = { bonus: ctx.bonus, extras: ctx.extras.length };
  let breakdown = roll();
  ctx.d20 = keptDie(breakdown);
  ctx.bonus += breakdown.total - ctx.d20;
  rederive(ctx);
  await engine.trigger('afterRoll', ctx);
  rederive(ctx);
  await engine.trigger('onRollResolved', ctx);
  rederive(ctx);
  // Fold what the stages added back into the breakdown, labelled, so its total is the roll's.
  const added = [
    ...(before.bonus ? [{ label: 'Before the roll', value: before.bonus }] : []),
    ...ctx.extras,
  ];
  if (ctx.d20 !== keptDie(breakdown)) breakdown = reconcile(breakdown, ctx.d20, breakdown.total - keptDie(breakdown)); // a hook rerolled the die
  if (added.length) breakdown = { ...breakdown, modifiers: [...breakdown.modifiers, ...added], total: ctx.total };
  if (log) await log(ctx, breakdown);
  return { ctx, breakdown };
}

/**
 * An attack roll's pass through the generic stages, after its own afterAttackRoll: a RollContext mirror (the AC its one
 * DC) runs afterRoll and onRollResolved, and whatever they changed — the d20, bonuses — is written back to the attack's
 * context, for the caller's usual re-derivation of total and hit.
 */
export async function attackRollStages(cid: string, atk: AttackContext): Promise<void> {
  const engine = getStateEngine(cid);
  const ctx: RollContext = { rollerId: atk.attackerId, rollerName: atk.attackerName, kind: 'attack', label: atk.sourceName, d20: atk.d20, bonus: atk.attackBonus, extras: [], total: 0, dcs: [atk.ac] };
  rederive(ctx);
  await engine.trigger('afterRoll', ctx);
  rederive(ctx);
  await engine.trigger('onRollResolved', ctx);
  atk.d20 = ctx.d20;
  atk.attackBonus = ctx.bonus + ctx.extras.reduce((sum, e) => sum + e.value, 0);
}
