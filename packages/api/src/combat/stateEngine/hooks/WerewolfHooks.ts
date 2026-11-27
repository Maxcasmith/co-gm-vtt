import type { DamageContext, TurnContext } from 'shared';
import { statMod } from 'shared';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { HealingBlockHook } from '@/combat/stateEngine/hooks/HealingBlockHook.ts';
import { ExpiryHook } from '@/combat/stateEngine/hooks/ExpiryHook.ts';
import { applyHealingToPlayer } from '@/combat/runtime/damage.ts';
import { getCharacter } from '@/storage.ts';
import { fightOf } from '@/state.ts';
import { postChat } from '@/partyGroups.ts';

/** Every hook the werewolf form registers goes under this source — leaving the form drops them by it. */
export const WEREWOLF_SOURCE = 'Werewolf Form';

/** Cursed Blood: at the start of each of its turns in werewolf form, the werewolf regains Con modifier + level Hit Points
 * (at least 0). A silvered hit's HealingBlockHook stops it — applyHealingToPlayer asks healingBlocked. Not at 0 HP. */
export class WerewolfRegenHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  async apply(_ctx: TurnContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const me = fightOf(cid, this.ownerId)?.findParticipant(this.ownerId);
    const char = await getCharacter(cid, this.ownerId);
    if (!me || !char?.werewolf || me.currentHp < 1 || me.currentHp >= me.maxHp) return;
    const amount = Math.max(0, statMod(char.stats.con) + (char.level ?? 1));
    if (amount > 0) applyHealingToPlayer(cid, me, this.ownerId, amount, 'Werewolf regeneration', this.ownerId);
  }
}

/** Hook kind of a creature whose weapons count as silvered and magical (a boss setback's "silvered") — read by resolveCreatureAttack. */
export const SILVERED_WEAPONS = 'silveredWeapons';

/** Query-only marker (like HealingBlockHook): its owner's weapon attacks are silvered and magical while it's on. */
export class SilveredWeaponsHook extends Hook<'beforeTurn'> {
  readonly stage = 'beforeTurn' as const;
  matches(ctx: TurnContext): boolean { return ctx.participantId === this.ownerId; }
  apply(): void {}
}

/** Cursed Blood: a hit from a silvered weapon — the werewolf can't regain Hit Points until the start of the attacker's next turn. */
export class SilverBaneHook extends Hook<'afterDamage'> {
  readonly stage = 'afterDamage' as const;

  matches(ctx: DamageContext): boolean {
    return ctx.targetId === this.ownerId && !!ctx.silvered && ctx.amount > 0;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    // A fresh silver hit replaces the last block (its expiry follows the newest attacker's turn).
    engine.unregisterBySource(this.ownerId, 'Silver');
    const block = new HealingBlockHook({ ownerId: this.ownerId, source: 'Silver', kind: 'healingBlock' });
    engine.register(block);
    engine.register(new ExpiryHook({ ownerId: this.ownerId, source: 'Silver', anchorId: ctx.sourceId, targetHookIds: [block.id] }));
    void postChat(cid, { text: `The silver burns — ${ctx.targetName} can't heal until ${fightOf(cid, ctx.sourceId)?.findParticipant(ctx.sourceId)?.name ?? 'the attacker'}'s next turn.`, senderName: 'System', timestamp: Date.now() }, [this.ownerId]);
  }
}
