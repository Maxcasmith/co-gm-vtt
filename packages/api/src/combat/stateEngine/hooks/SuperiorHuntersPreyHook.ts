import type { DamageContext } from 'shared';
import { hasFeature } from 'shared';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { fightOf, playerSocketIds } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { withinFt } from '@/combat/runtime/proximity.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { rollDice } from '@/combat/dice.ts';
import { postChat } from '@/partyGroups.ts';

const MARK = "Hunter's Mark";
const RANGE_FT = 30;

/**
 * Hunter 11 Superior Hunter's Prey (2024 PHB): once per turn, when you deal damage to the creature your Hunter's Mark is
 * on, you can also deal the spell's extra damage (1d6 Force) to a different creature you can see within 30 feet of it.
 * Read off the hit's own bonus lines (the mark's die landed); the second creature is picked from the sidebar — an AI-run
 * ranger takes the nearest. ponytail: "you can see" isn't checked; the mark's die isn't upcast-aware (it never is: 1d6).
 */
export class SuperiorHuntersPreyHook extends Hook<'afterDamage'> {
  readonly stage = 'afterDamage' as const;

  matches(ctx: DamageContext): boolean {
    return ctx.sourceId === this.ownerId && !!ctx.bonusSources?.some(b => b.sourceName === MARK);
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const fight = fightOf(cid, this.ownerId);
    const me = fight?.findParticipant(this.ownerId);
    const turn = `${fight?.currentRound?.number ?? 0}:${fight?.currentActor?.id ?? ''}`;
    if (!fight || !me || me.superiorPreyTurn === turn) return;
    const char = await getCharacter(cid, this.ownerId);
    if (!char) return; // registered only for a hero with the feature (buildPlayerParticipant)
    const near = fight.enemies.filter(e => !e.isDead() && e.id !== ctx.targetId && withinFt(cid, e.id, ctx.targetId, RANGE_FT));
    if (!near.length) return;
    const pick = playerSocketIds.get(this.ownerId)
      ? await offerReaction(cid, this.ownerId, near.map(e => ({ spellName: "Superior Hunter's Prey", key: e.id, kind: 'superiorPrey' as const, attackerName: char.name, sourceName: `${MARK} (1d6)`, targetName: e.name })))
      : near[0]!.id;
    const other = near.find(e => e.id === pick);
    if (!other || me.superiorPreyTurn === turn) return;
    me.superiorPreyTurn = turn;
    const dmg = await engine.trigger('beforeDamage', { sourceId: this.ownerId, targetId: other.id, targetName: other.name, amount: rollDice(hasFeature(char, 'Foe Slayer') ? '1d10' : '1d6'), damageType: 'Force', sourceName: MARK }); // Ranger 20 Foe Slayer: a d10
    const dealt = Math.max(0, dmg.amount);
    await applyDamageToCreature(cid, other.id, dealt, { sourceId: this.ownerId, damageType: 'Force' });
    void postChat(cid, { text: `${char.name}'s ${MARK} leaps to ${other.name} for ${dealt} Force damage.`, senderName: 'System', timestamp: Date.now() }, [this.ownerId]);
  }
}
