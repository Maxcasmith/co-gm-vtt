import type { AttackContext, Spell, HookSpec } from 'shared';
import { wandCorePerk } from 'shared';
import { Hook, type HookProps } from '../Hook.ts';
import type { StateEngine } from '../StateEngine.ts';
import { fightOf } from '../../../state.ts';
import { getCharacter } from '../../../storage.ts';
import { offerReaction } from '../reactionPrompt.ts';
import { rerollOffer } from './RerollOfferHook.ts';
import { cuttingWordsOffer } from '@/combat/stateEngine/cuttingWords.ts';
import { spellCastBlocker, trySpendSpellCast } from '../../runtime/resources.ts';
import { emitResources } from '../../runtime/shared.ts';
import { registerSpellHooks } from '../registerSpellHooks.ts';
import { findSpell } from '../../../routes/spells.ts';

/** Total AC a spell's hooks would add — what makes offering it worthwhile. */
function boostValueFor(hooks: HookSpec[] | undefined): number {
  return (hooks ?? []).filter(h => h.type === 'acModifier').reduce((sum, h) => sum + (h.value ?? 0), 0);
}

/**
 * Interrupts attack resolution to offer its owner every "defend" reaction spell (Shield, ...)
 * that's currently worth casting, and applies whichever one they pick.
 *
 * One broker per player, registered once at combat start — not one hook per spell — so a
 * player who knows more than one defend-shaped reaction sees them together in a single sidebar
 * offer instead of being asked about each spell in sequence.
 *
 * Silvery Barbs on the same hit is offered here too (rerollOffer), so the owner picks between Shield and
 * Barbs in one sidebar; RerollOfferHook leaves attacks on its own owner to this broker.
 *
 * Runs at low priority so any AC modifier already in play has been applied first; otherwise this
 * would offer Shield to someone whose Shield is already up.
 */
export class ReactionOfferHook extends Hook<'afterAttackRoll'> {
  readonly stage = 'afterAttackRoll' as const;

  constructor(props: HookProps) {
    super({ priority: -50, ...props });
  }

  matches(ctx: AttackContext): boolean {
    return ctx.targetId === this.ownerId && ctx.targetIsPlayer;
  }

  async apply(ctx: AttackContext, engine: StateEngine): Promise<void> {
    const cid = engine.campaignId;
    const participant = fightOf(cid, this.ownerId)?.findParticipant(this.ownerId);
    if (!participant?.hasResource('reaction')) return;
    if (engine.hasHookOwnedBy(this.ownerId, 'reactionLock')) return;

    const char = await getCharacter(cid, this.ownerId);
    if (!char) return;

    // ctx.hit is only re-derived by the runtime after the whole chain, so it can be stale by the
    // time this runs (a higher-priority AC modifier may have moved the goalposts). Recompute from
    // the live numbers instead: offer only spells that currently land and whose boost saves it.
    // Only what can be cast now, and only when AC can still turn it: a natural 20 hits whatever the AC, and a Shield with
    // no hand free for its Somatic component or no slot left can't be cast (Max, 2026-10-19: both were offered).
    const candidates: { spell: Spell; boost: number }[] = [];
    if (ctx.d20 !== 20) for (const name of char.spells ?? []) {
      const spell = findSpell(name);
      if (spell?.combat?.reactionTrigger?.on !== 'beingHit') continue;
      let boost = boostValueFor(spell.combat.hooks);
      if (boost <= 0) continue;
      boost += wandCorePerk(char, spell.school, 'acBonus'); // the AC registerSpellHooks will really grant
      const landsNow = ctx.total >= ctx.ac;
      const missesAfterBoost = ctx.total < ctx.ac + boost;
      if (landsNow && missesAfterBoost && !spellCastBlocker(char, spell.level, spell.name)) candidates.push({ spell, boost });
    }
    // Silvery Barbs on the same hit goes in the same sidebar — one Reaction, one pick.
    const reroll = await rerollOffer(ctx, 'afterAttackRoll', this.ownerId, engine);
    // Cutting Words on the hit too (College of Lore).
    const words = await cuttingWordsOffer(ctx, this.ownerId, engine);
    if (!candidates.length && !reroll && !words) return;

    const picked = await offerReaction(
      cid,
      this.ownerId,
      [
        ...candidates.map(c => ({
          spellName: c.spell.name, kind: 'defend' as const,
          attackerName: ctx.attackerName, sourceName: ctx.sourceName,
          attackTotal: ctx.total, currentAc: ctx.ac, boostedAc: ctx.ac + c.boost, roll: { d20: ctx.d20, total: ctx.total },
        })),
        ...(reroll?.options ?? []),
        ...(words?.options ?? []),
      ],
    );
    if (!picked) return;
    const chosen = candidates.find(c => c.spell.name === picked);
    if (!chosen) return words?.options.some(o => o.key === picked) ? words.settle(picked) : reroll?.settle(picked);

    // Re-check after the await — the player spent the whole window deciding, and anything could
    // have changed in it (another reaction resolved, the fight ended, the last slot went).
    if (!fightOf(cid, this.ownerId) || !participant.hasResource('reaction')) return;
    if (await trySpendSpellCast(cid, this.ownerId, char, chosen.spell.level, chosen.spell.name)) return;
    participant.trySpend('reaction');
    emitResources(cid, participant);

    await registerSpellHooks(engine, chosen.spell.combat?.hooks ?? [], chosen.spell.name, {
      ownerId: this.ownerId,
      casterId: this.ownerId,
      casterLevel: char.level ?? 1,
      slotLevel: chosen.spell.level,
      currentRound: fightOf(cid, this.ownerId)?.currentRound?.number ?? 1,
    });

    // Shield protects against the attack that triggered it, but the hook just registered only
    // fires on *subsequent* attacks — so the bonus is applied to this context directly too.
    ctx.ac += chosen.boost;
    console.log(`[reaction] ${participant.name} casts ${chosen.spell.name} — AC ${ctx.ac - chosen.boost} → ${ctx.ac} vs ${ctx.total}`);
  }
}
