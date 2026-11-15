import type { Character, DamageContext, ReactionOfferOption, TurnContext } from 'shared';
import type { Participant } from '@/domain/encounter.ts';
import { CREATURE_SIZES, hasFeature, speedFt, statMod } from 'shared';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { fightOf, io, playerSocketIds } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { emitCombatRoll, rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { applyCondition, restoreHide, revealHidden, hidRevealedThisTurn } from '@/combat/runtime/statusEffects.ts';
import { Hook, type HookProps } from '@/combat/stateEngine/Hook.ts';
import { coverFrom } from '@/combat/runtime/cover.ts';
import { tokenKey } from '@/combat/ai/planEvaluator.ts';
import { postChat } from '@/partyGroups.ts';

/** Cunning Strike's effects (2024 PHB Rogue 5; Stealth Attack from Thief 9 Supreme Sneak; Daze, Knock Out and Obscure from
 * Rogue 14 Devious Strikes) and the d6s of Sneak Attack each costs. */
const COST = { Poison: 1, Trip: 1, Withdraw: 1, 'Stealth Attack': 1, Daze: 2, 'Knock Out': 6, Obscure: 3 } as const;
type Effect = keyof typeof COST;
const EFFECTS = Object.keys(COST) as Effect[];
const DEVIOUS: Effect[] = ['Daze', 'Knock Out', 'Obscure'];
const LABEL = (e: Effect) => `Cunning Strike: ${e}`;

/** The rogue's Cunning Strike DC: 8 + Dexterity modifier + Proficiency Bonus. */
export const cunningStrikeDc = (char: Character) => 8 + statMod(char.stats.dex) + (char.proficiencyBonus ?? 2);

/**
 * Rogue 5, Cunning Strike (2024 PHB): when you deal Sneak Attack damage you can forgo 1d6 of it for one effect —
 * Poison (needs a Poisoner's Kit on you: Con save or Poisoned for 1 minute, repeating the save at the end of each of its
 * turns), Trip (a Large or smaller target: Dex save or Prone), Withdraw (move up to half your Speed right after, without
 * provoking). Asked as Sneak Attack fires, before its dice roll (OnHitBonusDamageHook.beforeRoll). A connected player picks
 * from the sidebar (no Reaction spent); an AI-run rogue keeps the damage. Returns the dice left to roll.
 */
export async function cunningStrike(engine: StateEngine, ctx: DamageContext, ownerId: string, dice: string): Promise<string> {
  const cid = engine.campaignId;
  const count = Number(dice.match(/^(\d+)d6$/)?.[1] ?? 0);
  if (count < 1 || !playerSocketIds.get(ownerId)) return dice;
  const char = await getCharacter(cid, ownerId);
  const fight = fightOf(cid, ownerId);
  const target = fight?.findParticipant(ctx.targetId);
  if (!char || !fight || !target?.creature || !hasFeature(char, 'Cunning Strike')) return dice;
  const hasKit = (char.inventory ?? []).some(i => i.name === "Poisoner's Kit");
  const tripable = CREATURE_SIZES.indexOf(target.creature.size ?? 'Medium') <= CREATURE_SIZES.indexOf('Large');
  const chosen: Effect[] = [];
  const usable = EFFECTS.filter(e => (e !== 'Poison' || hasKit) && (e !== 'Trip' || tripable) && (e !== 'Stealth Attack' || (hasFeature(char, 'Supreme Sneak') && hidRevealedThisTurn(cid, ownerId))) && (!DEVIOUS.includes(e) || hasFeature(char, 'Devious Strikes')));
  // Rogue 11 Improved Cunning Strike: up to two effects, each its own 1d6 — asked again after the first, the rest offered.
  const picks = hasFeature(char, 'Improved Cunning Strike') ? 2 : 1;
  let left = count;
  for (let i = 0; i < picks && left >= 1; i++) {
    const offer = usable.filter(e => !chosen.includes(e) && COST[e] <= left);
    const options: ReactionOfferOption[] = offer.map(e => ({ spellName: LABEL(e), key: LABEL(e), kind: 'cunningStrike', attackerName: char.name, sourceName: `${COST[e]}d6 of ${left}d6 Sneak Attack`, targetName: target.name }));
    const answer = options.length ? await offerReaction(cid, ownerId, options) : null;
    const pick = offer.find(e => LABEL(e) === answer);
    if (!pick) break;
    chosen.push(pick);
    left -= COST[pick];
  }
  // The effects land once this hit's damage has (Knock Out's "ends if it takes damage" mustn't see the hit that caused it).
  if (chosen.length) engine.register(new CunningEffectsHook({ ownerId, source: 'Cunning Strike', targetId: target.id, apply: async () => { for (const pick of chosen) await applyEffect(engine, char, ownerId, target, pick); } }));
  return `${left}d6`;
}

/** Runs the picked Cunning Strike effects after the Sneak Attack's own damage, once. */
class CunningEffectsHook extends Hook<'afterDamage'> {
  readonly stage = 'afterDamage' as const;
  private readonly targetId: string;
  private readonly run: () => Promise<void>;

  constructor(props: HookProps & { targetId: string; apply: () => Promise<void> }) {
    super(props);
    this.targetId = props.targetId;
    this.run = props.apply;
  }

  matches(ctx: DamageContext): boolean {
    return ctx.sourceId === this.ownerId && ctx.targetId === this.targetId;
  }

  async apply(_ctx: DamageContext, engine: StateEngine): Promise<void> {
    engine.unregister(this.id);
    await this.run();
  }
}

/** One Cunning Strike effect, paid for already. */
async function applyEffect(engine: StateEngine, char: Character, ownerId: string, target: Participant, pick: Effect): Promise<void> {
  const cid = engine.campaignId;
  const fight = fightOf(cid, ownerId)!; // the caller checked the rogue is in this fight
  const dc = cunningStrikeDc(char);
  const say = (text: string) => void postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [ownerId]);
  if (pick === 'Stealth Attack') {
    // The Hide holds through the attack; it ends at the turn's end unless the rogue is then behind Three-Quarters or Total
    // Cover from every enemy (StealthAttackHook).
    if (await restoreHide(cid, ownerId)) engine.register(new StealthAttackHook({ id: `stealth-attack:${ownerId}`, ownerId, source: LABEL(pick) }));
    say(`${char.name} strikes from hiding and stays unseen — if they end the turn behind cover.`);
  } else if (pick === 'Withdraw') {
    // Extra movement that doesn't provoke, like Tactical Shift (Participant.freeMoveFt).
    const me = fight.findParticipant(ownerId);
    const ft = Math.floor(speedFt(char) / 10) * 5;
    if (me) me.freeMoveFt += ft;
    const sid = playerSocketIds.get(ownerId);
    if (sid) io.to(sid).emit('movement:granted', { ft });
    say(`${char.name} strikes and slips away: ${ft} ft that won't provoke.`);
  } else if (DEVIOUS.includes(pick)) {
    // Daze: Con save or only an action or a Bonus Action on its next turn. Knock Out: Con save or Unconscious for a minute,
    // a Con save at the end of each of its turns, ending on any damage. Obscure: Dex save or Blinded until the end of its next turn.
    const ability = pick === 'Obscure' ? 'dex' : 'con';
    const condition = pick === 'Knock Out' ? 'Unconscious' : pick === 'Obscure' ? 'Blinded' : undefined;
    const { saved, breakdown } = await rollSavingThrow(cid, target.id, ability, dc, condition ? [condition] : []);
    emitCombatRoll(cid, target.id, { actorName: target.name, label: `${ability.toUpperCase()} save vs ${LABEL(pick)}`, dc, success: saved, breakdown });
    if (saved) return;
    const hookCtx = { ownerId: target.id, casterId: ownerId, casterLevel: char.level ?? 1, slotLevel: 0, currentRound: fight.currentRound?.number ?? 1, dc };
    if (pick === 'Daze') await registerSpellHooks(engine, [{ type: 'linkedActionEconomy', duration: { until: 'rounds', rounds: 2 } }], LABEL(pick), hookCtx);
    if (pick === 'Knock Out') await registerSpellHooks(engine, [{ type: 'recurringDamage', conditionName: 'Unconscious', saveToEnd: { ability: 'con' }, recurringStage: 'afterTurn', endsIfDamaged: true, duration: { until: 'rounds', rounds: 10 } }], LABEL(pick), hookCtx);
    if (pick === 'Obscure') await registerSpellHooks(engine, [{ type: 'recurringDamage', conditionName: 'Blinded', duration: { until: 'endOfOwnerNextTurn' } }], LABEL(pick), hookCtx);
    say(pick === 'Daze' ? `${target.name} is Dazed — only an action or a Bonus Action next turn.` : pick === 'Knock Out' ? `${char.name}'s strike knocks ${target.name} out cold.` : `${char.name}'s strike leaves ${target.name} Blinded.`);
  } else {
    const ability = pick === 'Poison' ? 'con' : 'dex';
    const { saved, breakdown } = await rollSavingThrow(cid, target.id, ability, dc, pick === 'Trip' ? ['Prone'] : []);
    emitCombatRoll(cid, target.id, { actorName: target.name, label: `${ability.toUpperCase()} save vs ${LABEL(pick)}`, dc, success: saved, breakdown });
    if (!saved && pick === 'Trip') await applyCondition(cid, target.id, 'Prone', ownerId);
    if (!saved && pick === 'Poison') {
      await registerSpellHooks(engine, [{ type: 'recurringDamage', conditionName: 'Poisoned', saveToEnd: { ability: 'con' }, recurringStage: 'afterTurn', duration: { until: 'rounds', rounds: 10 } }], LABEL(pick), {
        ownerId: target.id, casterId: ownerId, casterLevel: char.level ?? 1, slotLevel: 0, currentRound: fight.currentRound?.number ?? 1, dc,
      });
    }
    if (!saved) say(pick === 'Trip' ? `${char.name}'s strike knocks ${target.name} Prone.` : `${char.name}'s strike leaves ${target.name} Poisoned.`);
  }
}

/** Stealth Attack's end of turn: not behind Three-Quarters or Total Cover from every enemy, the Hide ends. Once, then gone. */
class StealthAttackHook extends Hook<'afterTurn'> {
  readonly stage = 'afterTurn' as const;

  matches(ctx: TurnContext): boolean {
    return ctx.participantId === this.ownerId;
  }

  async apply(_ctx: TurnContext, engine: StateEngine): Promise<void> {
    engine.unregister(this.id);
    const cid = engine.campaignId;
    const fight = fightOf(cid, this.ownerId);
    const me = fight?.findParticipant(this.ownerId);
    if (!fight || !me) return;
    const covered = fight.hostilesOf(me).filter(e => !e.isDead()).every(e => ['threeQuarters', 'total'].includes(coverFrom(cid, tokenKey(e), tokenKey(me))));
    if (!covered) await revealHidden(cid, this.ownerId);
  }
}
