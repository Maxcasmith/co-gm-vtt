import type { RollContext } from 'shared';
import { hasHeroicInspiration } from 'shared';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { engineSetups } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { rollD20, keptDie } from '@/combat/dice.ts';
import { spendResolve } from '@/combat/runtime/resolve.ts';

/** A d20 test that failed: below every DC it's measured against. An attack's natural 20 always hits, its natural 1 always misses. */
export function failedRoll(ctx: Pick<RollContext, 'kind' | 'd20' | 'total' | 'dcs'>): boolean {
  if (!ctx.dcs.length) return false;
  if (ctx.kind === 'attack') return ctx.d20 === 1 || (ctx.d20 !== 20 && ctx.total < ctx.dcs[0]!);
  return ctx.total < ctx.dcs[0]!;
}

/**
 * Heroic Inspiration (2024 PHB): "expend it to reroll any die immediately after rolling it, and you must use the new
 * roll." Here: a player's d20 test that failed, with a full Resolve meter, slides the sidebar out — whatever else
 * already touched the roll (Lucky, Advantage, Tactical Mind). Taken, the kept die is rolled again, the new one stands
 * and the meter empties. Not a Reaction. One hook for every campaign, on the generic afterRoll stage, after the other
 * after-roll offers (lower priority), in or out of a fight.
 */
export class HeroicInspirationHook extends Hook<'afterRoll'> {
  readonly stage = 'afterRoll' as const;

  matches(ctx: RollContext): boolean {
    return failedRoll(ctx);
  }

  async apply(ctx: RollContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const char = await getCharacter(cid, ctx.rollerId);
    if (!char || !hasHeroicInspiration(char)) return;
    const picked = await offerReaction(cid, ctx.rollerId, [{
      spellName: 'Heroic Inspiration', kind: 'heroicReroll', attackerName: ctx.rollerName, sourceName: ctx.label,
      attackTotal: ctx.total, roll: { d20: ctx.d20, total: ctx.total },
    }]);
    if (picked !== 'Heroic Inspiration' || !(await spendResolve(cid, ctx.rollerId))) return;
    const before = ctx.d20;
    ctx.d20 = keptDie(rollD20([], char)); // one fresh die; Halfling Luck still rerolls a 1
    console.log(`[heroic inspiration] ${ctx.rollerName} rerolls ${ctx.label}: ${before} → ${ctx.d20}`);
  }
}

engineSetups.push(engine => engine.register(new HeroicInspirationHook({ id: 'heroic-inspiration', ownerId: 'system', source: 'Heroic Inspiration', priority: -10 })));
