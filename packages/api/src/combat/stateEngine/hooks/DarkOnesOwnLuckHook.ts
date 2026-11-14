import type { RollContext } from 'shared';
import { hasFeature, resourceCurrent, trySpendResource } from 'shared';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { engineSetups, io, campaignRoom } from '@/state.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';

/**
 * 2024 PHB Fiend Patron 6, Dark One's Own Luck: an ability check or saving throw that falls short of its highest DC
 * slides the sidebar out with "+1d10" while a use is left (Charisma modifier per Long Rest). Taken, the d10 joins the roll
 * and the use is spent whatever it does — once per roll by construction (one afterRoll pass). Like Tactical Mind, a roll
 * with no DC known offers nothing, and nobody at the socket (an AI-run hero) means the roll stands.
 */
export class DarkOnesOwnLuckHook extends Hook<'afterRoll'> {
  readonly stage = 'afterRoll' as const;

  matches(ctx: RollContext): boolean {
    return (ctx.kind === 'check' || ctx.kind === 'save') && ctx.dcs.length > 0 && ctx.total < ctx.dcs.at(-1)!;
  }

  async apply(ctx: RollContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const char = await getCharacter(cid, ctx.rollerId);
    if (!char || !hasFeature(char, "Dark One's Own Luck") || resourceCurrent(char, 'darkOnesOwnLuck') <= 0) return;
    const picked = await offerReaction(cid, ctx.rollerId, [{
      spellName: "Dark One's Own Luck", kind: 'darkLuck', attackerName: ctx.rollerName, sourceName: ctx.label,
      attackTotal: ctx.total, roll: { d20: ctx.d20, total: ctx.total },
    }]);
    if (!picked) return;
    const fresh = (await getCharacter(cid, ctx.rollerId)) ?? char;
    const resourceUses = trySpendResource(fresh, 'darkOnesOwnLuck');
    if (!resourceUses) return;
    await updateCharacter(cid, ctx.rollerId, c => ({ ...c, resourceUses }));
    io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: ctx.rollerId, resourceUses });
    ctx.extras.push({ label: "Dark One's Own Luck (1d10)", value: Math.floor(Math.random() * 10) + 1 });
  }
}

engineSetups.push(engine => engine.register(new DarkOnesOwnLuckHook({ id: 'dark-ones-own-luck', ownerId: 'system', source: "Dark One's Own Luck" })));
