import type { RollContext } from 'shared';
import { classLevel, hasFeature, resourceCurrent, trySpendResource } from 'shared';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { engineSetups, io, campaignRoom } from '@/state.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { rollDice } from '@/combat/dice.ts';

/**
 * 2024 PHB Fighter 9 Indomitable: a failed saving throw can be rerolled with a bonus equal to the Fighter level — the new
 * roll stands. Uses: 1 per Long Rest (2 from 13, 3 from 17). Offered from the sidebar on the generic afterRoll stage when
 * the save is short of its DC, like Dark One's Own Luck; no DC known, no offer; a connected player only.
 */
export class IndomitableHook extends Hook<'afterRoll'> {
  readonly stage = 'afterRoll' as const;

  matches(ctx: RollContext): boolean {
    return ctx.kind === 'save' && ctx.dcs.length > 0 && ctx.total < ctx.dcs.at(-1)!;
  }

  async apply(ctx: RollContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const char = await getCharacter(cid, ctx.rollerId);
    if (!char || !hasFeature(char, 'Indomitable') || resourceCurrent(char, 'indomitable') <= 0) return;
    const bonus = classLevel(char, 'Fighter');
    const picked = await offerReaction(cid, ctx.rollerId, [{
      spellName: 'Indomitable', kind: 'indomitable', attackerName: ctx.rollerName, sourceName: ctx.label,
      attackTotal: ctx.total, roll: { d20: ctx.d20, total: ctx.total }, targetName: `+${bonus}`,
    }]);
    if (!picked) return;
    const resourceUses = trySpendResource((await getCharacter(cid, ctx.rollerId)) ?? char, 'indomitable');
    if (!resourceUses) return;
    await updateCharacter(cid, ctx.rollerId, c => ({ ...c, resourceUses }));
    io.to(campaignRoom(cid)).emit('combat:player:featureResources', { characterId: ctx.rollerId, resourceUses });
    ctx.d20 = rollDice('1d20');
    ctx.extras.push({ label: `Indomitable (+${bonus})`, value: bonus });
  }
}

engineSetups.push(engine => engine.register(new IndomitableHook({ id: 'indomitable', ownerId: 'system', source: 'Indomitable' })));
