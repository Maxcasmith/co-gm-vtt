import { closedDoorCells, gap3dFt, hasLineOfSight, heightGapFt } from 'shared';
import { hutHides } from '@/combat/runtime/magicCircle.ts';
import { fightOf, fightDungeon, positionsOf } from '../../state.ts';
import { sizeOf, tokenKey } from '../ai/planEvaluator.ts';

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
  if (hutHides(cid, fromId, toId)) return false; // Leomund's Tiny Hut: opaque from outside
  return hasLineOfSight(dungeon.cells, here.gx, here.gy, there.gx, there.gy, closedDoorCells(dungeon));
}

/** How high off the ground a fight participant is (Participant.elevationFt — a flyer); 0 for anyone else. */
export const elevationOf = (cid: string, id: string): number => fightOf(cid, id)?.findParticipant(id)?.elevationFt ?? 0;

/** Feet between two participants — nearest cell to nearest cell, so a big creature's whole space counts, and height as a
 * third grid axis (shared gap3dFt). Undefined when either has no position. */
export function feetApart(cid: string, aId: string, bId: string): number | undefined {
  const a = cellOfId(cid, aId);
  const b = cellOfId(cid, bId);
  const pa = fightOf(cid, aId)?.findParticipant(aId), pb = fightOf(cid, bId)?.findParticipant(bId);
  return a && b && pa && pb ? gap3dFt(a, sizeOf(pa), pa.elevationFt, b, sizeOf(pb), pb.elevationFt) : undefined;
}

/** Feet between two participants up and down only (shared heightGapFt) — 0 when either isn't in the fight. */
export function heightApart(cid: string, aId: string, bId: string): number {
  const pa = fightOf(cid, aId)?.findParticipant(aId), pb = fightOf(cid, bId)?.findParticipant(bId);
  return pa && pb ? heightGapFt(pa.elevationFt, sizeOf(pa), pb.elevationFt, sizeOf(pb)) : 0;
}

/** Whether two participants stand within `ft` feet of each other (feetApart, height included). False when either has no position. */
export function withinFt(cid: string, aId: string, bId: string, ft: number): boolean {
  const d = feetApart(cid, aId, bId);
  return d !== undefined && d <= ft;
}
