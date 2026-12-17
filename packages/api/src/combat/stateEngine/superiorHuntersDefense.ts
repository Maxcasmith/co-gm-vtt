import type { DamageContext } from 'shared';
import { hasFeature } from 'shared';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { fightOf } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { emitResources } from '@/combat/runtime/shared.ts';
import { postChat } from '@/partyGroups.ts';

const DEFENSE = "Superior Hunter's Defense";

/**
 * Hunter 15, Superior Hunter's Defense (2024 PHB): when you take damage, take a Reaction to have Resistance to that damage
 * and any other damage of the same type until the end of the current turn. Runs after every other Resistance (priority
 * below the aura's), so damage the ranger already resists isn't offered — Resistance doesn't stack. The type is kept on
 * this broker with the turn it was taken in; later damage of it that turn is halved without asking. Like every reaction
 * prompt, a connected player is asked; an AI-run ranger doesn't use it.
 */
export class SuperiorHuntersDefenseHook extends Hook<'beforeDamage'> {
  readonly stage = 'beforeDamage' as const;
  override readonly perType = true;
  private resisting: { type: string; turn: string } | undefined;

  constructor(props: HookProps) {
    super({ priority: -2, ...props });
  }

  matches(ctx: DamageContext): boolean {
    return ctx.targetId === this.ownerId && !ctx.missed && ctx.amount > 0 && !!ctx.damageType;
  }

  async apply(ctx: DamageContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const fight = fightOf(cid, this.ownerId);
    const owner = fight?.findParticipant(this.ownerId);
    if (!fight || !owner) return;
    const type = ctx.damageType!.toLowerCase(); // matches() checked it
    if (ctx.resistances?.some(r => r.label.toLowerCase().includes(`${type} resistance`))) return;
    const turn = `${fight.id}:${fight.currentRound?.number ?? 0}:${fight.currentActor?.id ?? ''}`;
    const resist = () => {
      const before = ctx.amount;
      ctx.amount = Math.floor(ctx.amount / 2);
      (ctx.resistances ??= []).push({ label: `${DEFENSE} (${ctx.damageType} resistance)`, before, after: ctx.amount });
      return before;
    };
    if (this.resisting?.type === type && this.resisting.turn === turn) { resist(); return; }
    if (!owner.hasResource('reaction') || engine.hasHookOwnedBy(this.ownerId, 'reactionLock')) return;
    const char = await getCharacter(cid, this.ownerId);
    if (!char || !hasFeature(char, DEFENSE)) return;
    const attacker = fight.findParticipant(ctx.sourceId)?.name ?? ctx.sourceName;
    const option = { spellName: DEFENSE, key: DEFENSE, kind: 'huntersDefense' as const, attackerName: attacker, sourceName: `${ctx.sourceName} (${ctx.damageType})`, attackTotal: ctx.amount };
    if (await offerReaction(cid, this.ownerId, [option]) !== DEFENSE) return;
    if (!fightOf(cid, this.ownerId) || !owner.trySpend('reaction')) return;
    emitResources(cid, owner);
    this.resisting = { type, turn };
    const before = resist();
    void postChat(cid, { text: `${owner.name} braces against ${ctx.damageType} damage until the end of the turn: ${before} halved to ${ctx.amount}.`, senderName: 'System', timestamp: Date.now() }, [this.ownerId]);
  }
}
