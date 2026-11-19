import type { TurnContext } from 'shared';
import { paladinAuraFt, statMod } from 'shared';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { fightOf } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { withinFt } from '@/combat/runtime/proximity.ts';
import { applyDamageToCreature, applyDamageToPlayer } from '@/combat/runtime/damage.ts';
import { postChat } from '@/partyGroups.ts';

const NIMBUS = 'Holy Nimbus';

/**
 * Oath of Devotion 20 Holy Nimbus's Radiant Damage: while it's up (the ability's castMarker, source "Holy Nimbus"), an enemy
 * starting its turn in the paladin's Aura of Protection takes Radiant damage equal to their Charisma modifier + Proficiency
 * Bonus. Registered at fight join for a hero with the feature; does nothing until the ability's used.
 */
export class HolyNimbusHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;

  matches(): boolean {
    return true; // anyone's turn start: apply() checks who
  }

  async apply(ctx: TurnContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    if (!engine.hasHookFromSource(this.ownerId, NIMBUS)) return;
    const fight = fightOf(cid, this.ownerId);
    const me = fight?.findParticipant(this.ownerId);
    const them = fight?.findParticipant(ctx.participantId);
    if (!me || !them || them.isDead() || them.teamId === me.teamId) return;
    const char = await getCharacter(cid, this.ownerId);
    if (!char || !withinFt(cid, this.ownerId, them.id, paladinAuraFt(char))) return;
    const amount = Math.max(0, statMod(char.stats.cha) + (char.proficiencyBonus ?? 2));
    const dmg = await engine.trigger('beforeDamage', { sourceId: this.ownerId, targetId: them.id, targetName: them.name, amount, damageType: 'Radiant', sourceName: NIMBUS });
    const dealt = Math.max(0, dmg.amount);
    if (them.isPlayer) await applyDamageToPlayer(cid, them, dealt, { charId: them.id, sourceId: this.ownerId, damageType: 'Radiant' });
    else await applyDamageToCreature(cid, them.id, dealt, { sourceId: this.ownerId, damageType: 'Radiant' });
    await engine.trigger('afterDamage', dmg);
    void postChat(cid, { text: `${char.name}'s Holy Nimbus sears ${them.name} for ${dealt} Radiant damage.`, senderName: 'System', timestamp: Date.now() }, [this.ownerId]);
  }
}
