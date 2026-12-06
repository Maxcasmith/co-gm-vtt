import type { Setback } from 'shared';
import type { Creature } from '../domain/creature.ts';
import { fightOf } from '../state.ts';
import { postChat } from '../partyGroups.ts';
import { cancelBattlefieldAction, dressForRoom } from './battlefield.ts';
import { applySetback, explainSetback } from './setbackCommands.ts';

/**
 * Setbacks — a boss's "phase 2". As its HP crosses each threshold it says its line and the fight changes: the commands
 * its Planning VDM composed (combat/setbackCommands.ts) run on the engine's hooks. A bought boss (dungeon/bossBudget.ts)
 * turns as many times as it paid for; one built before point-buy, as many as its CR gives (setbackCount); the thresholds split its HP evenly (one at half, two at
 * two-thirds and a third, three at the quarters).
 */

/** ponytail: CR bands, tune once real campaigns reach higher CRs. */
export function setbackCount(cr: number): number {
  return cr <= 4 ? 1 : cr <= 10 ? 2 : 3;
}

/** HP fractions the setbacks fire at, highest first. */
export function setbackThresholds(count: number): number[] {
  return Array.from({ length: count }, (_, i) => (count - i) / (count + 1));
}

async function fire(cid: string, boss: Creature, s: Setback): Promise<void> {
  const actor = fightOf(cid, boss.id)?.findParticipant(boss.id);
  if (!actor) return;
  console.log(`[setback] ${boss.name}: ${s.name} — ${JSON.stringify(s.commands)}`);
  await postChat(cid, { text: s.line, senderName: 'Virtual DM', timestamp: Date.now() }, [boss.id]);
  // The fight turning breaks its focus: whatever it had readied is lost.
  await cancelBattlefieldAction(cid, boss, 'the fight turns');
  await applySetback(cid, boss, actor, s);
  for (const said of explainSetback(boss, s)) await postChat(cid, { text: said, senderName: 'Combat', timestamp: Date.now(), rulesNote: true }, [boss.id]);
}

/** The setbacks a boss turns through: all it bought, or as many as its CR gives one built before point-buy. */
const setbacksOf = (boss: Creature): Setback[] => (boss.build ? boss.setbacks : boss.setbacks.slice(0, setbackCount(boss.cr)));

/** After a hit on a living boss: every threshold its HP has now crossed fires, once each, in order — at the share of its
 * HP a co-GM game's GM set (Setback.atHp), else its place in an even split. */
export async function checkSetbacks(cid: string, boss: Creature): Promise<void> {
  if (boss.setbacksFired < boss.setbacks.length) await dressForRoom(cid, boss); // its lines in this room's terms
  const setbacks = setbacksOf(boss);
  const even = setbackThresholds(setbacks.length);
  const at = (i: number) => setbacks[i]!.atHp ?? even[i]!;
  while (boss.setbacksFired < setbacks.length && !boss.isDead() && boss.currentHp <= at(boss.setbacksFired) * boss.hp) await turn(cid, boss, setbacks);
}

/** A co-GM game's GM fires the boss's next setback now, whatever its HP (docs/CO-GM.md, chunk 2c). False: none left. */
export async function fireNextSetback(cid: string, boss: Creature): Promise<boolean> {
  const setbacks = setbacksOf(boss);
  if (boss.isDead() || boss.setbacksFired >= setbacks.length) return false;
  await dressForRoom(cid, boss);
  await turn(cid, boss, setbacks);
  return true;
}

/** Its next setback fires, and adds its next moveset, if it has one: new tricks on top of the old. */
async function turn(cid: string, boss: Creature, setbacks: Setback[]): Promise<void> {
  const phase = ++boss.setbacksFired;
  await fire(cid, boss, setbacks[phase - 1]!);
  const set = boss.movesets[phase - 1];
  if (set) boss.switchMoveset(set, phase);
}
