import { closedDoorCells, speedFt } from 'shared';
import { getCharacter } from '../../storage.ts';
import { fightOf, positionsOf, dungeonOf } from '../../state.ts';
import type { Participant } from '../../domain/encounter.ts';
import { tokenKey } from '../ai/planEvaluator.ts';
import { walkParticipant } from './movement.ts';
import { conditionsHolder, effectiveSpeedFor } from './statusEffects.ts';

type Cell = { gx: number; gy: number };
const distFt = (a: Cell, b: Cell) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy)) * 5;

/**
 * The cell within `maxSteps` of `from` that ends farthest from `threat`, as the wall-aware walk would reach it
 * (8-directional, 5 ft a step, other creatures in the way). Of equally far cells, one that isn't ground the dungeon
 * marks as hazardous wins, then the nearer one — "the safest route" in Dissonant Whispers' words.
 */
function farthestCell(
  cells: number[][], from: Cell, threat: Cell, maxSteps: number, occupied: Set<string>, doorBlocked: Set<string> | undefined, hazardous: Set<string>,
): Cell {
  const key = (x: number, y: number) => `${x},${y}`;
  const steps = new Map<string, number>([[key(from.gx, from.gy), 0]]);
  const queue: Cell[] = [from];
  let best = { cell: from, dist: distFt(from, threat), hazard: hazardous.has(key(from.gx, from.gy)), steps: 0 };
  for (let i = 0; i < queue.length; i++) {
    const { gx, gy } = queue[i]!;
    const here = steps.get(key(gx, gy))!;
    if (here >= maxSteps) continue;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if ((dx === 0 && dy === 0)) continue;
        const nx = gx + dx, ny = gy + dy;
        const k = key(nx, ny);
        if (nx < 0 || ny < 0 || cells[ny]?.[nx] !== 1 || steps.has(k) || occupied.has(k) || doorBlocked?.has(k)) continue;
        steps.set(k, here + 1);
        queue.push({ gx: nx, gy: ny });
        const cand = { cell: { gx: nx, gy: ny }, dist: distFt({ gx: nx, gy: ny }, threat), hazard: hazardous.has(k), steps: here + 1 };
        if (cand.dist > best.dist || (cand.dist === best.dist && (Number(cand.hazard) < Number(best.hazard) || (cand.hazard === best.hazard && cand.steps < best.steps)))) best = cand;
      }
    }
  }
  return best.cell;
}

/**
 * Walks `mover` with its own Speed toward `anchor` (stopping within `stopWithinFt`) or as far from it as it can
 * get — the movement Command's Approach/Flee and Dissonant Whispers compel. The step-by-step walk is the one
 * every AI creature uses, so traps, hazards and Opportunity Attacks along the way happen as for any walk;
 * `safely` marks the mover as Disengaged for it (Dissonant Whispers: "using the safest route").
 * Returns whether it moved at all.
 */
export async function compelledWalk(
  cid: string, mover: Participant, anchorId: string, direction: 'toward' | 'away', opts: { stopWithinFt?: number; safely?: boolean } = {},
): Promise<boolean> {
  const fight = fightOf(cid, mover.id);
  const anchor = fight?.findParticipant(anchorId);
  if (!fight || !anchor) return false;
  const key = tokenKey(mover);
  const from = positionsOf(cid, key)[key];
  const to = positionsOf(cid, tokenKey(anchor))[tokenKey(anchor)];
  if (!from || !to) return false;

  const base = mover.creature?.speed ?? (mover.isPlayer ? speedFt((await getCharacter(cid, mover.id))!) : 30);
  const maxFt = await effectiveSpeedFor(cid, mover.id, base);
  const conditions = (await conditionsHolder(cid, mover.id))?.conditions;

  const dungeon = dungeonOf(cid, key);
  let destination: Cell = to;
  if (direction === 'away') {
    if (!dungeon?.cells) {
      destination = { gx: from.gx + Math.sign(from.gx - to.gx) * Math.floor(maxFt / 5), gy: from.gy + Math.sign(from.gy - to.gy) * Math.floor(maxFt / 5) };
    } else {
      const positions = positionsOf(cid, key);
      const occupied = new Set(Object.entries(positions).filter(([k]) => k !== key && !fight.findParticipant(k)?.isDead()).map(([, p]) => `${p.gx},${p.gy}`));
      const hazardous = new Set((dungeon.hazardCells ?? []).filter(h => h.saveEffect || h.multiplier).map(h => `${h.gx},${h.gy}`));
      destination = farthestCell(dungeon.cells, from, to, Math.floor(maxFt / 5), occupied, closedDoorCells(dungeon, { forMovement: true }), hazardous);
    }
  }

  const wasDisengaging = mover.disengaging;
  if (opts.safely) mover.disengaging = true;
  const end = await walkParticipant(cid, mover, from, 'approach', destination, maxFt, direction === 'toward' ? (opts.stopWithinFt ?? 5) : 0, conditions, { forced: true });
  mover.disengaging = wasDisengaging;
  return end.gx !== from.gx || end.gy !== from.gy;
}
