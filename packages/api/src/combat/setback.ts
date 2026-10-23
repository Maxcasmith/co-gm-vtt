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

/** After a hit on a living boss: every threshold its HP has now crossed fires, once each, in order. */
export async function checkSetbacks(cid: string, boss: Creature): Promise<void> {
  if (boss.setbacksFired < boss.setbacks.length) await dressForRoom(cid, boss); // its lines in this room's terms
  const setbacks = boss.build ? boss.setbacks : boss.setbacks.slice(0, setbackCount(boss.cr));
  const thresholds = setbackThresholds(setbacks.length);
  while (boss.setbacksFired < setbacks.length && !boss.isDead() && boss.currentHp <= thresholds[boss.setbacksFired]! * boss.hp) {
    const phase = ++boss.setbacksFired;
    await fire(cid, boss, setbacks[phase - 1]!);
    // Every setback also adds its next moveset, if it has one: new tricks on top of the old.
    const set = boss.movesets[phase - 1];
    if (set) {
      boss.switchMoveset(set, phase);
    }
  }
}
