import type { Setback } from 'shared';
import type { Creature } from '../domain/creature.ts';
import { fightOf, getStateEngine } from '../state.ts';
import { postChat } from '../partyGroups.ts';
import { executeSpecialAction } from './ai/executor.ts';
import { cancelBattlefieldAction, dressForRoom } from './battlefield.ts';
import { AcModifierHook } from './stateEngine/hooks/AcModifierHook.ts';
import { SetbackHazardHook } from './stateEngine/hooks/SetbackHazardHook.ts';

/**
 * Setbacks — a boss's "phase 2". As its HP crosses each threshold it says its line and the fight changes for the rest of
 * it: ground that hurts the party each turn, reinforcements, a frenzy, or a harder hide. How many it gets is its CR's
 * call, not the stat block's, so tougher bosses turn more often; the thresholds split its HP evenly (one at half, two at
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

/** What the table is told the fight now does, in the engine's words — only a hazard, which asks something of them each
 * turn. More swings, more AC or new tricks show in the fight itself (Max, 2026-10-22: those lines go). */
function explain(s: Setback): string | undefined {
  return s.effect.kind === 'hazard' ? `From now on, at the start of each of your turns: ${s.effect.save.toUpperCase()} save DC ${s.effect.dc} or take ${s.effect.damage} ${s.effect.damageType.toLowerCase()} damage.` : undefined;
}

async function fire(cid: string, boss: Creature, s: Setback): Promise<void> {
  const actor = fightOf(cid, boss.id)?.findParticipant(boss.id);
  if (!actor) return;
  console.log(`[setback] ${boss.name}: ${s.effect.kind}`);
  await postChat(cid, { text: s.line, senderName: 'Virtual DM', timestamp: Date.now() }, [boss.id]);
  // The fight turning breaks its focus: whatever it had readied is lost (an enrage below readies a fresh one at once).
  await cancelBattlefieldAction(cid, boss, 'the fight turns');
  const engine = getStateEngine(cid);
  switch (s.effect.kind) {
    case 'hazard':
      engine.register(new SetbackHazardHook({ ownerId: boss.id, source: `${boss.name}'s lair`, kind: 'setbackHazard', save: s.effect.save, dc: s.effect.dc, damage: s.effect.damage, damageType: s.effect.damageType }));
      break;
    case 'reinforcements':
      await executeSpecialAction(cid, actor, { id: `${boss.id}-setback`, kind: 'summon', name: 'Reinforcements', templateRole: 'Infantry', count: s.effect.count, triggerRoundsUnchallenged: 0 }, actor, 0);
      break;
    case 'enrage':
      boss.multiattack++;
      boss.battlefield.cooldown = 0;
      break;
    case 'harden':
      engine.register(new AcModifierHook({ ownerId: boss.id, source: `${boss.name}'s setback`, kind: 'acModifier', value: 2 }));
      break;
  }
  const said = explain(s);
  if (said) await postChat(cid, { text: said, senderName: 'Combat', timestamp: Date.now(), rulesNote: true }, [boss.id]);
}

/** After a hit on a living boss: every threshold its HP has now crossed fires, once each, in order. */
export async function checkSetbacks(cid: string, boss: Creature): Promise<void> {
  if (boss.setbacksFired < boss.setbacks.length) await dressForRoom(cid, boss); // its lines in this room's terms
  const setbacks = boss.setbacks.slice(0, setbackCount(boss.cr));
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
