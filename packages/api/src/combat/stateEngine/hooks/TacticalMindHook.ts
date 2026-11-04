import type { RollContext } from 'shared';
import { classLevel, highestDcCleared, resourceCurrent, trySpendResource } from 'shared';
import { Hook } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { engineSetups, io, campaignRoom } from '../../../state.ts';
import { getCharacter, updateCharacter } from '../../../storage.ts';
import { offerReaction } from '../reactionPrompt.ts';

/**
 * 2024 PHB Fighter 2 Tactical Mind: a check that falls short of what it's measured against — below the highest of its
 * DCs — slides the reaction sidebar out with "+1d10" while the Fighter has a Second Wind. Taken, the d10 joins the roll;
 * the Second Wind is spent only if that clears a DC the roll hadn't (RAW: "the use isn't expended if you still fail").
 * Declined, timed out, or nobody at the socket (an offline or AI-run hero): the roll stands. Checks with no DC known
 * (a DM check asked with none) offer nothing — there's no failure to weigh. One hook for every campaign, on the
 * generic afterRoll stage, in or out of a fight.
 */
export class TacticalMindHook extends Hook<'afterRoll'> {
  readonly stage = 'afterRoll' as const;

  matches(ctx: RollContext): boolean {
    return ctx.kind === 'check' && ctx.dcs.length > 0 && ctx.total < ctx.dcs.at(-1)!;
  }

  async apply(ctx: RollContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const char = await getCharacter(cid, ctx.rollerId);
    if (!char || classLevel(char, 'Fighter') < 2 || resourceCurrent(char, 'secondWind') <= 0) return;
    const picked = await offerReaction(cid, ctx.rollerId, [{
      spellName: 'Tactical Mind', kind: 'boost', attackerName: ctx.rollerName, sourceName: ctx.label,
      attackTotal: ctx.total, roll: { d20: ctx.d20, total: ctx.total },
    }]);
    if (!picked) return;
    const d10 = Math.floor(Math.random() * 10) + 1;
    const before = highestDcCleared(ctx, ctx.total) ?? -Infinity;
    ctx.extras.push({ label: 'Tactical Mind (1d10)', value: d10 });
    const after = highestDcCleared(ctx, ctx.total + d10) ?? -Infinity;
    if (after <= before) return; // still short of a new DC: the Second Wind is kept
    const fresh = (await getCharacter(cid, ctx.rollerId)) ?? char;
    const resourceUses = trySpendResource(fresh, 'secondWind');
    if (!resourceUses) return;
    await updateCharacter(cid, ctx.rollerId, c => ({ ...c, resourceUses }));
    io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: ctx.rollerId, resourceUses });
  }
}

engineSetups.push(engine => engine.register(new TacticalMindHook({ id: 'tactical-mind', ownerId: 'system', source: 'Tactical Mind' })));
