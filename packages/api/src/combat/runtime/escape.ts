import type { Condition } from 'shared';
import { heightApart } from './proximity.ts';
import type { Participant } from '../../domain/encounter.ts';
import { io, fightOf, getStateEngine, positionsOf, playerSocketIds, toFightOf } from '../../state.ts';
import { postChat } from '../../partyGroups.ts';
import { fmtMod } from '../dice.ts';
import { tokenKey } from '../ai/planEvaluator.ts';
import { RecurringDamageHook } from '../stateEngine/hooks/RecurringDamageHook.ts';
import { emitCombatRoll } from './rolls.ts';
import { endSpellEarly } from './spellEnd.ts';
import { hasHostileWithinMeleeRange, trySpendAction } from '../../socketHandlers/combat.ts';

const REACH_FT = 5;

/** The hold on `targetId` a skill check can break: a recurringDamage hook tracking `name` (any, if unnamed) that carries an escapeSkillCheck (Entangle, Ensnaring Strike). */
export function escapableHold(cid: string, targetId: string, name?: Condition): RecurringDamageHook | undefined {
  return getStateEngine(cid).getHooksOwnedBy(targetId, 'recurringDamage')
    .find((h): h is RecurringDamageHook => h instanceof RecurringDamageHook && !!h.escapeSkillCheck && (!name || h.tracks(name)));
}

/**
 * `rollerId` spends their action on the skill check that frees `targetId` from what holds it (Entangle: "A Restrained creature can take an
 * action to make a Strength (Athletics) check against your spell save DC"; Ensnaring Strike: "The target or a creature within reach of it").
 * Someone other than the target needs the hold to say helpers may try (`escapeHelpers`) and must be within 5 ft. A success frees the target
 * and, when the spell says so (`escapeEndsSpell`), ends the spell for everyone. Nothing is spent when the attempt is refused.
 */
export async function resolveHoldEscape(cid: string, rollerId: string, targetId: string, name?: Condition): Promise<boolean> {
  const fight = fightOf(cid, rollerId);
  const roller = fight?.findParticipant(rollerId);
  const target = fight?.findParticipant(targetId);
  const hook = escapableHold(cid, targetId, name);
  if (!fight || !roller || !target || !hook?.escapeSkillCheck || roller.isDown()) return false;
  const refuse = (reason: string) => { const sid = playerSocketIds.get(rollerId); if (sid) io.to(sid).emit('combat:attack:blocked', { reason }); return false; };
  if (roller.id !== target.id) {
    if (!hook.escapeHelpers) return refuse(`${target.name} has to free itself`);
    const here = positionsOf(cid, tokenKey(roller))[tokenKey(roller)];
    const there = positionsOf(cid, tokenKey(target))[tokenKey(target)];
    if (!here || !there || Math.max(Math.abs(here.gx - there.gx), Math.abs(here.gy - there.gy)) * 5 > REACH_FT || heightApart(cid, roller.id, target.id) > REACH_FT) return refuse(`${target.name} is out of reach`);
  }
  if (!trySpendAction(cid, rollerId, 'action')) return false;

  const result = await hook.attemptEscape(getStateEngine(cid), rollerId);
  if (!result) return false;
  const held = name ?? hook.conditionName ?? 'Restrained';
  console.log(`[escape] ${roller.name} attempts ${hook.escapeSkillCheck} for ${target.name} vs DC${result.dc}: d20+${result.bonus}=${result.total} — ${result.succeeded ? 'FREE' : 'STUCK'}`);
  const who = roller.id === target.id ? `${target.name} attempts to escape` : `${roller.name} tries to free ${target.name}`;
  void postChat(cid, {
    text: `${who} (${hook.escapeSkillCheck} ${fmtMod(result.bonus)}, DC${result.dc}): ${result.total} — ${result.succeeded ? 'breaks free!' : 'still stuck.'}`,
    senderName: 'System', timestamp: Date.now(), breakdown: result.breakdown,
  }, [rollerId]);
  toFightOf(cid, targetId).emit('combat:condition:escape:result', {
    targetId, targetName: target.name, name: held, skill: hook.escapeSkillCheck,
    roll: result.roll, bonus: result.bonus, total: result.total, dc: result.dc, succeeded: result.succeeded, breakdown: result.breakdown,
  });
  emitCombatRoll(cid, rollerId, { actorName: roller.name, label: `${hook.escapeSkillCheck} to free ${target.name} from ${held}`, dc: result.dc, success: result.succeeded, breakdown: result.breakdown });
  if (result.succeeded && hook.escapeEndsSpell) await endSpellEarly(cid, hook);
  return true;
}

/**
 * An AI-run creature or party member that is held by something a skill check can break spends its action on getting free — unless
 * someone is within reach to hit instead. Called as its turn starts, before its kit plans what is left.
 */
export async function autoEscape(cid: string, actor: Participant): Promise<void> {
  if (!escapableHold(cid, actor.id)) return;
  const at = positionsOf(cid, tokenKey(actor))[tokenKey(actor)];
  if (at && hasHostileWithinMeleeRange(cid, actor.id, at.gx, at.gy)) return;
  await resolveHoldEscape(cid, actor.id, actor.id);
}
