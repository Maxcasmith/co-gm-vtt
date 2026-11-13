import type { DamageContext } from 'shared';
import { hasFeature } from 'shared';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { fightOf } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { emitResources } from '@/combat/runtime/shared.ts';
import { postChat } from '@/partyGroups.ts';

const UNCANNY = 'Uncanny Dodge';

/**
 * Rogue 5, Uncanny Dodge (2024 PHB): when an attacker you can see hits you with an attack roll, take a Reaction to halve
 * the attack's damage against you (rounded down). After the flat cuts (Deflect Attacks 4, wards 5), before Resistance —
 * 2024 applies Resistance last. Like every reaction prompt, a connected player is asked; an AI-run rogue doesn't use it.
 * ponytail: "can see" isn't checked — an unseen attacker's hit is offered too.
 */
export class UncannyDodgeHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;

  constructor(props: HookProps) {
    super({ priority: 3, ...props });
  }

  matches(ctx: DamageContext): boolean {
    // isMelee is set on every attack's damage (weapon hits, creature attacks, Opportunity Attacks), never on a spell save's.
    return ctx.targetId === this.ownerId && ctx.sourceId !== this.ownerId && ctx.isMelee !== undefined && !ctx.missed && ctx.amount > 1;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const fight = fightOf(cid, this.ownerId);
    const owner = fight?.findParticipant(this.ownerId);
    if (!owner?.hasResource('reaction') || engine.hasHookOwnedBy(this.ownerId, 'reactionLock')) return;
    const char = await getCharacter(cid, this.ownerId);
    if (!char || !hasFeature(char, UNCANNY)) return;
    const attacker = fight?.findParticipant(ctx.sourceId)?.name ?? ctx.sourceName;
    const option = { spellName: UNCANNY, key: UNCANNY, kind: 'uncannyDodge' as const, attackerName: attacker, sourceName: ctx.sourceName, attackTotal: ctx.amount };
    if (await offerReaction(cid, this.ownerId, [option]) !== UNCANNY) return;
    if (!fightOf(cid, this.ownerId) || !owner.trySpend('reaction')) return;
    emitResources(cid, owner);
    const before = ctx.amount;
    ctx.amount = Math.floor(ctx.amount / 2);
    (ctx.resistances ??= []).push({ label: UNCANNY, before, after: ctx.amount });
    void postChat(cid, { text: `${owner.name} dodges ${attacker}'s ${ctx.sourceName}: ${before} damage halved to ${ctx.amount}.`, senderName: 'System', timestamp: Date.now() }, [this.ownerId]);
  }
}
