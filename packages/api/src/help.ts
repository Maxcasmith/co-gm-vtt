// The Help action out of a fight (2024 PHB, Max 2026-10-18): a party member helps another with what they're about to
// do, and the helped one's next ability check has Advantage — only if the helper is proficient in that check's skill.
// The helper says so themselves (the action classifier's `help`). The skill is the one the helped one actually rolls,
// not one the helper names: 20b named the right skill about half the time (experiments/obstacle/bench.ts SET=help).
// It lasts for the helped one's next check, and is gone once they're answered without a roll (session.ts).
import type { Character } from 'shared';
import { proficientIn } from './combat/runtime/rolls.ts';

/** Help on offer: helper by `${cid}:${helped}`. */
const offered = new Map<string, string>();

export function offerHelp(cid: string, helper: string, helped: string): void {
  offered.set(`${cid}:${helped}`, helper);
}

export function clearHelp(cid: string, helped: string): void {
  offered.delete(`${cid}:${helped}`);
}

/** `roller` is making a `skill` check: uses up any help on offer. Advantage when the helper is trained in it; else why
 * not, to post. */
export function takeHelp(cid: string, roller: string, skill: string | undefined, chars: Character[]): { advantage: boolean; why?: string } {
  const name = offered.get(`${cid}:${roller}`);
  if (!name) return { advantage: false };
  offered.delete(`${cid}:${roller}`);
  const helper = chars.find(c => c.name === name);
  if (!skill || !helper) return { advantage: false };
  if (!proficientIn(helper, skill)) return { advantage: false, why: `${name} isn't trained in ${skill}, so the help gives no edge.` };
  return { advantage: true };
}
