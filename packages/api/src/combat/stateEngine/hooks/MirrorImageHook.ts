import type { AttackContext } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { fightOf } from '../../../state.ts';
import { postChat } from '../../../partyGroups.ts';
import { resolveHit, rollDice } from '../../dice.ts';

/**
 * Illusory duplicates (2024 Mirror Image): each time an attack roll would hit the owner, a d6 for each duplicate left — any 3 or
 * higher and a duplicate is struck instead and destroyed; the attack sets `negatedBy`, which every attack path reads once the
 * hit is re-derived (the d20 itself, a natural 20 included, is untouched). A Blinded attacker, or one with Blindsight or
 * Truesight, isn't fooled. With no duplicates left the spell ends. Runs after the AC modifiers (low priority).
 */
export class MirrorImageHook extends Hook<'afterAttackRoll'> {
  readonly stage = 'afterAttackRoll' as const;
  duplicates: number;

  constructor(props: HookProps & { duplicates: number }) {
    super({ priority: -50, ...props });
    this.duplicates = props.duplicates;
  }

  matches(ctx: AttackContext): boolean {
    return ctx.targetId === this.ownerId && this.duplicates > 0 && !ctx.negatedBy;
  }

  async apply(ctx: AttackContext, engine: StateEngine): Promise<void> {
    if (!resolveHit(ctx.d20, ctx.attackBonus, ctx.ac)) return;
    const attacker = fightOf(engine.campaignId, ctx.attackerId)?.findParticipant(ctx.attackerId);
    const conditions = attacker?.creature?.conditions ?? [];
    const senses = attacker?.creature?.senses ?? attacker?.senses ?? [];
    if (conditions.some(c => c.name === 'Blinded') || senses.some(s => s.kind === 'blindsight' || s.kind === 'truesight')) return;
    const rolls = Array.from({ length: this.duplicates }, () => rollDice('1d6'));
    if (!rolls.some(r => r >= 3)) return;
    this.duplicates -= 1;
    ctx.negatedBy = this.source;
    void postChat(engine.campaignId, { text: `${ctx.attackerName} strikes one of ${ctx.targetName}'s duplicates (${rolls.join(', ')}) — it vanishes; ${this.duplicates} left.`, senderName: 'Combat', timestamp: Date.now() }, [this.ownerId]);
    if (this.duplicates === 0) engine.unregisterBySource(this.ownerId, this.source);
  }
}
