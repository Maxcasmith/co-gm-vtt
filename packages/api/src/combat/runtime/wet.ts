import type { DamageContext } from 'shared';
import { WET_LIGHTNING_DICE, WET_ROUNDS } from 'shared';
import { fightOf, getStateEngine } from '../../state.ts';
import { Hook } from '../stateEngine/Hook.ts';
import type { StateEngine } from '../stateEngine/StateEngine.ts';
import { EndOfOwnerTurnExpiryHook, RoundExpiryHook } from '../stateEngine/hooks/ExpiryHook.ts';
import { rollDice } from '../dice.ts';
import { applyCondition, clearCondition, conditionsHolder } from './statusEffects.ts';
import { extinguishBurning } from './burning.ts';

/**
 * Wet (our own condition, Max 2026-11-12 — shared objects.ts WET_*): soaked for WET_ROUNDS, from Create or Destroy Water's
 * rain or a Water head. While it lasts, one hook on the creature reads every hit it takes:
 * - Fire is halved and dries it.
 * - Cold that lands, unless it came from a save the creature made, freezes it: Restrained until the end of its next turn,
 *   the water turned to ice (dried).
 * - Lightning deals WET_LIGHTNING_DICE more. (Lightning arcing to every Wet creature is the Lightning head's, ammoHeads.ts.)
 * It can't burn: becoming Wet puts out Burning, and Burning won't land on it (statusEffects applyCondition).
 */
const hookId = (targetId: string) => `wet:${targetId}`;
const expiryId = (targetId: string) => `wet-expiry:${targetId}`;

export const isWet = async (cid: string, targetId: string): Promise<boolean> =>
  !!(await conditionsHolder(cid, targetId))?.conditions?.some(c => c.name === 'Wet');

class WetHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;
  override readonly perType = true;

  matches(ctx: DamageContext): boolean {
    return ctx.targetId === this.ownerId && ctx.amount > 0 && /^(fire|cold|lightning)$/i.test(ctx.damageType ?? '');
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const type = ctx.damageType!.toLowerCase(); // matches() only lets a typed hit through
    if (type === 'lightning') { ctx.amount += rollDice(WET_LIGHTNING_DICE); return; }
    if (type === 'fire') { ctx.amount = Math.floor(ctx.amount / 2); await clearCondition(cid, this.ownerId, 'Wet'); return; }
    if (ctx.saved) return;
    await clearCondition(cid, this.ownerId, 'Wet');
    await freeze(cid, this.ownerId, ctx.sourceId);
  }
}

/** Restrained until the end of its own next turn. */
async function freeze(cid: string, targetId: string, sourceId: string): Promise<void> {
  await applyCondition(cid, targetId, 'Restrained', sourceId);
  const fight = fightOf(cid, targetId);
  if (!fight) return;
  getStateEngine(cid).register(new EndOfOwnerTurnExpiryHook({
    ownerId: targetId, source: 'Frozen', targetHookIds: [],
    skipCurrentTurn: fight.currentActor?.id === targetId, clearCondition: { ownerId: targetId, name: 'Restrained' },
  }));
}

/** Called as Wet lands (applyCondition): puts out its fire, and starts the hook and the round timer — afresh if already Wet. */
export async function onWet(cid: string, targetId: string): Promise<void> {
  await extinguishBurning(cid, targetId);
  await clearCondition(cid, targetId, 'Burning');
  const engine = getStateEngine(cid);
  dropWetHooks(cid, targetId);
  engine.register(new WetHook({ id: hookId(targetId), ownerId: targetId, source: 'Wet', priority: 10 }));
  const round = fightOf(cid, targetId)?.currentRound?.number;
  if (round !== undefined) {
    engine.register(new RoundExpiryHook({
      id: expiryId(targetId), ownerId: targetId, source: 'Wet', targetHookIds: [hookId(targetId)],
      expiresOnRound: round + WET_ROUNDS, clearCondition: { ownerId: targetId, name: 'Wet' },
    }));
  }
}

/** Called as Wet ends, however it ends. */
export function dropWetHooks(cid: string, targetId: string): void {
  const engine = getStateEngine(cid);
  engine.unregister(hookId(targetId));
  engine.unregister(expiryId(targetId));
}
