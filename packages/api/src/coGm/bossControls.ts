import type { Creature } from '../domain/creature.ts';
import { fightsIn } from '../state.ts';
import { fireNextSetback } from '../combat/setback.ts';
import { queueLegendary } from '../combat/legendary.ts';
import { GmRefusal } from './refusal.ts';

// A boss's controls on the GM's seat (docs/CO-GM.md, chunk 2c), usable any time in its fight, not only on its turn.

/** The living boss with this id in one of the game's fights. */
function bossIn(cid: string, id: unknown): Creature {
  const creature = typeof id === 'string' ? fightsIn(cid).map(f => f.findCreature(id)).find(c => !!c) : undefined;
  if (!creature || creature.isDead()) throw new GmRefusal('That creature is not in a fight');
  return creature;
}

/** Fires the boss's next setback now. */
export async function gmFireSetback(cid: string, id: unknown): Promise<void> {
  if (!(await fireNextSetback(cid, bossIn(cid, id)))) throw new GmRefusal('It has no setbacks left');
}

/** Queues one of its legendary options, on a hero in its fight, for after the current turn. */
export function gmQueueLegendary(cid: string, id: unknown, option: unknown, targetId: unknown): void {
  const boss = bossIn(cid, id);
  const fight = fightsIn(cid).find(f => f.findCreature(boss.id) === boss);
  const target = typeof targetId === 'string' ? fight?.findParticipant(targetId) : undefined;
  const refused = queueLegendary(boss, option, target && !target.isDown() && target.id !== boss.id ? target : undefined);
  if (refused) throw new GmRefusal(refused);
}
