import { offhandAttackFor, speedFt } from 'shared';
import { getCharacter } from '../../storage.ts';
import { fightOf, positionsOf } from '../../state.ts';
import { postChat } from '../../partyGroups.ts';
import type { Participant } from '../../domain/encounter.ts';
import { tokenKey } from '../ai/planEvaluator.ts';
import { advanceTurn } from './lifecycle.ts';
import { walkParticipant, resolveOpportunityAttack } from './movement.ts';
import { effectiveSpeedFor } from './statusEffects.ts';
import { canSee, feetApart } from './proximity.ts';
import { isVanished } from './vanish.ts';
import { weaponFor } from './ai.ts';
import { delay } from './shared.ts';
import { resolvePlayerAttack, trySpendAction } from '../../socketHandlers/combat.ts';

const CLAW_REACH_FT = 5;

/** The closest creature the werewolf can see — enemy or ally, never itself; ties go to turn order. */
export function feralTarget(cid: string, actor: Participant): Participant | undefined {
  const fight = fightOf(cid, actor.id);
  if (!fight) return undefined;
  let best: { p: Participant; ft: number } | undefined;
  for (const p of fight.turnOrder) {
    if (p.id === actor.id || p.isDown() || p.isDead() || isVanished(cid, p.id) || !canSee(cid, actor.id, p.id)) continue;
    const ft = feetApart(cid, actor.id, p.id);
    if (ft !== undefined && (!best || ft < best.ft)) best = { p, ft };
  }
  return best?.p;
}

/** One claw swing at `target`: a creature through the ordinary attack (Vex, off hand and all); a hero — the curse doesn't
 * care whose side they're on — through the one weapon swing that can land on a player (resolveOpportunityAttack). */
async function claw(cid: string, actor: Participant, target: Participant, hand: 'action' | 'bonusAction'): Promise<void> {
  const char = await getCharacter(cid, actor.id);
  if (!char?.werewolf || actor.isDown() || target.isDown()) return;
  if (!target.isPlayer) {
    const weapon = hand === 'action' ? weaponFor(char) : offhandAttackFor(char)?.weapon;
    if (!weapon) return;
    await resolvePlayerAttack(cid, {
      attackerId: actor.id, attackerName: actor.name, targetId: target.id, weapon,
      ...(hand === 'bonusAction' ? { actionType: 'bonusAction' as const, isOffhand: true } : {}),
    }, { autoCleave: true });
    return;
  }
  if (!trySpendAction(cid, actor.id, hand)) return;
  await resolveOpportunityAttack(cid, actor, target, 'a feral claw attack');
}

/**
 * Cursed Blood, below half HP: the curse plays the turn. The werewolf runs at the closest creature it can see, friend or
 * foe, and claws it with its Action and its Bonus Action, then the turn passes. Called from emitTurn in place of the
 * player's client (and an aiControlled hero's tactics).
 */
export async function runFeralTurn(cid: string, actor: Participant): Promise<void> {
  const encounter = fightOf(cid, actor.id);
  if (!encounter) return;
  const char = await getCharacter(cid, actor.id);
  const target = feralTarget(cid, actor);
  void postChat(cid, { text: target ? `${actor.name} snarls and lunges at ${target.name}!` : `${actor.name} howls, finding nothing to tear at.`, senderName: 'System', timestamp: Date.now() }, [actor.id]);
  if (char && target && (feetApart(cid, actor.id, target.id) ?? Infinity) > CLAW_REACH_FT) {
    const key = tokenKey(actor);
    const from = positionsOf(cid, key)[key];
    const to = positionsOf(cid, tokenKey(target))[tokenKey(target)];
    const budget = Math.max(0, (await effectiveSpeedFor(cid, actor.id, speedFt(char))) - actor.standUpCostFt);
    if (from && to && budget > 0) await walkParticipant(cid, actor, from, 'approach', to, budget, CLAW_REACH_FT, char.conditions);
  }
  if (target && !encounter.ended && (feetApart(cid, actor.id, target.id) ?? Infinity) <= CLAW_REACH_FT) {
    await claw(cid, actor, target, 'action');
    if (!encounter.ended) await claw(cid, actor, target, 'bonusAction');
  }
  // Dropped mid-turn (an Opportunity Attack on the run) — applyDamageToPlayer already ended the turn.
  if (encounter.ended || actor.isDown() || encounter.currentActor !== actor) return;
  await delay(600);
  advanceTurn(cid, encounter);
}
