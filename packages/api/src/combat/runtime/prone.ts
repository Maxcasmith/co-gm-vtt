import { clearCondition, effectiveSpeedFor, conditionsHolder } from './statusEffects.ts';
import type { Participant } from '../../domain/encounter.ts';
import { getStateEngine } from '../../state.ts';
import { RecurringDamageHook } from '../stateEngine/hooks/RecurringDamageHook.ts';

/**
 * Standing up from Prone (2024 PHB): costs movement equal to half your Speed, and can't be done at
 * Speed 0. Crawling (moving while Prone) costs double — the client's moveCostMultiplier for a
 * player, nothing for a creature, which stands up first. The shared rule lives here so the player's
 * Stand up action (`combat:stand`) and the AI's automatic stand at the start of its turn agree.
 */
export const standUpCostFt = (speedFt: number): number => Math.floor(speedFt / 2);

/** Ends Prone for `targetId` if it's prone and able to stand. Returns the movement it cost, or undefined if nothing happened. */
export async function standUp(cid: string, targetId: string, baseSpeedFt: number): Promise<number | undefined> {
  const holder = await conditionsHolder(cid, targetId);
  if (!holder?.conditions?.some(c => c.name === 'Prone')) return undefined;
  // A spell that holds the creature down (Tasha's Hideous Laughter: "it can't end the Prone condition on itself") keeps it there.
  if (getStateEngine(cid).getHooksOwnedBy(targetId, 'recurringDamage').some(h => h instanceof RecurringDamageHook && h.tracks('Prone'))) return undefined;
  const speed = await effectiveSpeedFor(cid, targetId, baseSpeedFt);
  if (speed <= 0) return undefined;
  await clearCondition(cid, targetId, 'Prone');
  return standUpCostFt(speed);
}

/** A creature (or AI-run party member) on its own turn stands up straight away, paying the movement before its kit plans the turn. */
export async function autoStandUp(cid: string, actor: Participant, baseSpeedFt: number): Promise<void> {
  const cost = await standUp(cid, actor.id, baseSpeedFt);
  if (cost !== undefined) actor.standUpCostFt = cost;
}
