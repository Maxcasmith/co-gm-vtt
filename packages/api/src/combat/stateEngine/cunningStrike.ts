import type { Character, DamageContext, ReactionOfferOption } from 'shared';
import { CREATURE_SIZES, hasFeature, speedFt, statMod } from 'shared';
import type { StateEngine } from '@/combat/stateEngine/StateEngine.ts';
import { offerReaction } from '@/combat/stateEngine/reactionPrompt.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { fightOf, io, playerSocketIds } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { emitCombatRoll, rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { postChat } from '@/partyGroups.ts';

/** Cunning Strike's effects (2024 PHB Rogue 5), each costing 1d6 of the Sneak Attack. */
const EFFECTS = ['Poison', 'Trip', 'Withdraw'] as const;
type Effect = typeof EFFECTS[number];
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
  const usable = EFFECTS.filter(e => (e !== 'Poison' || hasKit) && (e !== 'Trip' || tripable));
  const options: ReactionOfferOption[] = usable.map(e => ({ spellName: LABEL(e), key: LABEL(e), kind: 'cunningStrike', attackerName: char.name, sourceName: `1d6 of ${dice} Sneak Attack`, targetName: target.name }));
  const answer = options.length ? await offerReaction(cid, ownerId, options) : null;
  const pick = usable.find(e => LABEL(e) === answer);
  if (!pick) return dice;
  const dc = cunningStrikeDc(char);
  const say = (text: string) => void postChat(cid, { text, senderName: 'System', timestamp: Date.now() }, [ownerId]);
  if (pick === 'Withdraw') {
    // Extra movement that doesn't provoke, like Tactical Shift (Participant.freeMoveFt).
    const me = fight.findParticipant(ownerId);
    const ft = Math.floor(speedFt(char) / 10) * 5;
    if (me) me.freeMoveFt += ft;
    const sid = playerSocketIds.get(ownerId);
    if (sid) io.to(sid).emit('movement:granted', { ft });
    say(`${char.name} strikes and slips away: ${ft} ft that won't provoke.`);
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
  return `${count - 1}d6`;
}
