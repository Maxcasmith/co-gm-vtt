import type { DamageContext } from 'shared';
import { ENERGY_RESISTANCE, statMod } from 'shared';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { fightOf, playerSocketIds } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { seesWithin } from '@/combat/stateEngine/hooks/RerollOfferHook.ts';
import { applyDamageToCreature, applyDamageToPlayer } from '@/combat/runtime/damage.ts';
import { emitCombatRoll, rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { emitResources } from '@/combat/runtime/shared.ts';
import { rollDice } from '@/combat/dice.ts';
import { postChat } from '@/partyGroups.ts';

const REDIRECT = 'Energy Redirection';

/**
 * Epic Boon of Energy Resistance — Energy Redirection (2024 PHB): taking damage of one of the two types the boon resists, a
 * Reaction sends damage of that type at another creature you can see within 60 feet: a Dexterity save (DC 8 + Constitution
 * modifier + Proficiency Bonus) or 2d12 + Constitution modifier. The creature is picked from the sidebar (one option each);
 * like every reaction prompt, a connected player only. ponytail: Total Cover isn't checked (seesWithin's walls and doors are).
 */
export class EnergyRedirectionHook extends Hook<'afterDamage'> {
  readonly stage = 'afterDamage' as const;
  override readonly perType = true;

  matches(ctx: DamageContext): boolean {
    return ctx.targetId === this.ownerId && ctx.amount > 0 && !!ctx.damageType && ctx.sourceName !== REDIRECT;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const fight = fightOf(cid, this.ownerId);
    const me = fight?.findParticipant(this.ownerId);
    if (!fight || !me?.hasResource('reaction') || engine.hasHookOwnedBy(this.ownerId, 'reactionLock') || !playerSocketIds.get(this.ownerId)) return;
    const char = await getCharacter(cid, this.ownerId);
    const type = ctx.damageType!; // matches() checked it
    if (!char?.feats?.includes(ENERGY_RESISTANCE) || !char.featureChoices?.[ENERGY_RESISTANCE]?.some(t => t.toLowerCase() === type.toLowerCase())) return;
    const near = fight.turnOrder.filter(p => p.id !== this.ownerId && !p.isDead() && seesWithin(cid, this.ownerId, p.id, 60));
    if (!near.length) return;
    const picked = await offerReaction(cid, this.ownerId, near.map(p => ({ spellName: REDIRECT, key: p.id, kind: 'energyRedirection' as const, attackerName: char.name, sourceName: `${type} (2d12 + Con)`, targetName: p.name })));
    const target = near.find(p => p.id === picked);
    if (!target || target.isDead() || !me.trySpend('reaction')) return;
    emitResources(cid, me);
    const con = statMod(char.stats.con);
    const dc = 8 + con + (char.proficiencyBonus ?? 2);
    const { saved, breakdown } = await rollSavingThrow(cid, target.id, 'dex', dc);
    emitCombatRoll(cid, target.id, { actorName: target.name, label: `DEX save vs ${REDIRECT}`, dc, success: saved, breakdown });
    if (saved) {
      void postChat(cid, { text: `${target.name} dodges ${char.name}'s redirected ${type.toLowerCase()} energy.`, senderName: 'System', timestamp: Date.now() }, [this.ownerId]);
      return;
    }
    const dmg = await engine.trigger('beforeDamage', { sourceId: this.ownerId, targetId: target.id, targetName: target.name, amount: rollDice('2d12') + con, damageType: type, sourceName: REDIRECT });
    const dealt = Math.max(0, dmg.amount);
    if (target.isPlayer) await applyDamageToPlayer(cid, target, dealt, { charId: target.id, sourceId: this.ownerId, damageType: type });
    else await applyDamageToCreature(cid, target.id, dealt, { sourceId: this.ownerId, damageType: type });
    await engine.trigger('afterDamage', dmg);
    void postChat(cid, { text: `${char.name} redirects the ${type.toLowerCase()} energy into ${target.name} for ${dealt} damage.`, senderName: 'System', timestamp: Date.now() }, [this.ownerId]);
  }
}
