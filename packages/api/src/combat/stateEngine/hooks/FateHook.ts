import type { RollContext } from 'shared';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { engineSetups, fightOf, playerSocketIds } from '@/state.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { seesWithin } from '@/combat/stateEngine/hooks/RerollOfferHook.ts';
import { rollDice } from '@/combat/dice.ts';

const FATE = 'Boon of Fate';

/**
 * Epic Boon of Fate — Improve Fate (2024 PHB): when you or a creature within 60 feet succeeds or fails a D20 Test, roll 2d4
 * and add or subtract it. Once, then not again until Initiative is rolled or a rest (Participant.fateUsed — a new
 * participant each fight). Read where it helps: an own-side roll that fell short of its highest DC gets +2d4; another
 * side's roll that made its lowest DC gets −2d4. Saving throws and ability checks — every roll the afterRoll stage sees;
 * attack rolls don't pass through it. A connected holder is asked; out of a fight there's no participant to hold the use.
 */
export class FateHook extends Hook<'afterRoll'> {
  readonly stage = 'afterRoll' as const;

  matches(ctx: RollContext): boolean {
    return ctx.dcs.length > 0;
  }

  async apply(ctx: RollContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const fight = fightOf(cid, ctx.rollerId);
    const roller = fight?.findParticipant(ctx.rollerId);
    if (!fight || !roller) return;
    // Participant.hasFate is read off the sheet at fight join, so a roll with no holder in the fight costs no sheet read.
    for (const holder of fight.turnOrder.filter(p => p.hasFate && !p.fateUsed && !p.isDead() && playerSocketIds.get(p.id))) {
      if (holder.id !== roller.id && !seesWithin(cid, holder.id, roller.id, 60)) continue;
      const ally = holder.teamId === roller.teamId;
      const failed = ctx.total < ctx.dcs.at(-1)!;
      const made = ctx.total >= ctx.dcs[0]!;
      if (ally ? !failed : !made) continue;
      const sign = ally ? '+' : '−';
      const picked = await offerReaction(cid, holder.id, [{
        spellName: FATE, kind: 'fate', attackerName: ctx.rollerName, sourceName: ctx.label, attackTotal: ctx.total,
        roll: { d20: ctx.d20, total: ctx.total }, targetName: `${sign}2d4`,
      }]);
      if (picked !== FATE || holder.fateUsed) continue;
      holder.fateUsed = true;
      const n = rollDice('2d4');
      ctx.extras.push({ label: `${FATE} (${sign}2d4)`, value: ally ? n : -n });
      return; // one Fate on one roll
    }
  }
}

engineSetups.push(engine => engine.register(new FateHook({ id: 'fate', ownerId: 'system', source: FATE })));
