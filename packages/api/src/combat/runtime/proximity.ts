import { hasLineOfSight, closedDoorCells } from 'shared';
import { fightOf, fightDungeon, positionsOf } from '../../state.ts';
import { tokenKey } from '../ai/planEvaluator.ts';

/** Where a fight participant stands, by its id (a player's token is keyed by name, everyone else's by id). */
export function cellOfId(cid: string, id: string): { gx: number; gy: number } | undefined {
  const p = fightOf(cid, id)?.findParticipant(id);
  return p ? positionsOf(cid, tokenKey(p))[tokenKey(p)] : undefined;
}

/** Whether `fromId` has a clear line to `toId`: no wall or shut door between. True when there is no map or no position to say otherwise. */
export function canSee(cid: string, fromId: string, toId: string): boolean {
  const fight = fightOf(cid, fromId);
  const dungeon = fight && fightDungeon(cid, fight);
  const here = cellOfId(cid, fromId);
  const there = cellOfId(cid, toId);
  if (!here || !there || !dungeon?.cells) return true;
  return hasLineOfSight(dungeon.cells, here.gx, here.gy, there.gx, there.gy, closedDoorCells(dungeon));
}

/** Whether two participants stand within `ft` feet of each other (Chebyshev, 5 ft a cell). False when either has no position. */
export function withinFt(cid: string, aId: string, bId: string, ft: number): boolean {
  const a = cellOfId(cid, aId);
  const b = cellOfId(cid, bId);
  return !!a && !!b && Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy)) * 5 <= ft;
}
