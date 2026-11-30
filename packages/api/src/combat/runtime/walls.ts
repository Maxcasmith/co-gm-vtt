// A conjured wall (Wall of Force, Wall of Stone; meta `raisesWall`): a line of `lengthFt` from the cast's point toward its aim,
// laid as wall cells on the map — so movement, line of sight and every path read it with no special case. A cell a creature
// stands in stays open (it keeps its space); one already wall is left alone. The map entity `raisedWall` remembers which cells
// it made, and they go back to floor when the concentration ends (breakConcentration → lowerWallsOf).
import { randomUUID } from 'node:crypto';
import type { DungeonEntity, Spell } from 'shared';
import { spellDurationSecs, straightLine } from 'shared';
import { dungeonsIn, fightOf, fightDungeon } from '@/state.ts';
import { saveDungeon } from '@/storage.ts';
import { broadcastDungeon } from '@/dungeon/index.ts';
import { tokenKey } from '@/combat/ai/planEvaluator.ts';
import { postChat } from '@/partyGroups.ts';

type Cell = { gx: number; gy: number };

export async function raiseWall(cid: string, casterId: string, casterName: string, spell: Spell, at: Cell, aim: Cell | undefined): Promise<void> {
  const meta = spell.combat?.raisesWall;
  const fight = fightOf(cid, casterId);
  const dungeon = fight && fightDungeon(cid, fight);
  if (!meta || !fight || !dungeon?.cells) return;
  const start = { gx: Math.floor(at.gx), gy: Math.floor(at.gy) };
  const n = Math.round(meta.lengthFt / 5);
  const line = meta.ringFt ? ring(start, Math.round(meta.ringFt / 5)) : [start, ...(aim ? straightLine(start.gx, start.gy, Math.floor(aim.gx), Math.floor(aim.gy), n - 1) : [])];
  const taken = new Set(fight.turnOrder.filter(p => !p.isDead()).map(p => dungeon.positions?.[tokenKey(p)]).filter((c): c is Cell => !!c).map(c => `${c.gx},${c.gy}`));
  const cells = line.filter(c => dungeon.cells[c.gy]?.[c.gx] === 1 && !taken.has(`${c.gx},${c.gy}`));
  for (const c of cells) dungeon.cells[c.gy]![c.gx] = 0;
  // A wall not held by concentration (Prismatic Wall) lasts its duration, then sweepGameTimeExpiries takes it down.
  const lasts = /concentration/i.test(spell.duration) ? undefined : spellDurationSecs(spell);
  const now = lasts ? await (await import('@/combat/runtime/environment.ts')).getWorldTimeSecs(cid) : 0;
  const entity = { id: randomUUID(), type: 'object', name: spell.name, x: start.gx, y: start.gy, discovered: true, ...(lasts ? { expiresAtSecs: now + lasts } : {}), raisedWall: { casterId, cells, ...(meta.force ? { force: true } : {}) } } as DungeonEntity;
  dungeon.entities = [...dungeon.entities, entity];
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  void postChat(cid, { text: `${casterName} casts ${spell.name}: a wall springs up, ${cells.length * 5} ft long.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}

/** The spell ended: its wall's cells are floor again. */
export function lowerWallsOf(cid: string, casterId: string, spellName: string): void {
  for (const dungeon of dungeonsIn(cid)) {
    const walls = dungeon.entities.filter(e => e.raisedWall?.casterId === casterId && e.name === spellName);
    if (!walls.length) continue;
    for (const w of walls) for (const c of w.raisedWall!.cells) if (dungeon.cells[c.gy]) dungeon.cells[c.gy]![c.gx] = 1;
    dungeon.entities = dungeon.entities.filter(e => !walls.includes(e));
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
  }
}

/** Passwall: from the cast's point, every wall cell straight on away from the caster for `depthFt`, opened for the spell's duration. */
export async function openPassage(cid: string, casterId: string, casterName: string, spell: Spell, at: Cell, nowSecs: number): Promise<void> {
  const meta = spell.combat?.opensPassage;
  const fight = fightOf(cid, casterId);
  const dungeon = fight && fightDungeon(cid, fight);
  const me = dungeon?.positions?.[casterName];
  if (!meta || !dungeon?.cells || !me) return;
  const start = { gx: Math.floor(at.gx), gy: Math.floor(at.gy) };
  const sx = Math.sign(start.gx - me.gx), sy = Math.sign(start.gy - me.gy); // straight on, away from the caster
  const line = Array.from({ length: Math.round(meta.depthFt / 5) }, (_, k) => ({ gx: start.gx + sx * k, gy: start.gy + sy * k }));
  const cells: Cell[] = [];
  for (const c of line) { if (dungeon.cells[c.gy]?.[c.gx] !== 0) break; cells.push(c); }
  if (!cells.length) return;
  for (const c of cells) dungeon.cells[c.gy]![c.gx] = 1;
  const secs = spellDurationSecs(spell) ?? 3600;
  dungeon.entities = [...dungeon.entities, { id: randomUUID(), type: 'object', name: spell.name, x: start.gx, y: start.gy, discovered: true, expiresAtSecs: nowSecs + secs, openedPassage: { cells } } as DungeonEntity];
  await saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
  void postChat(cid, { text: `${casterName} casts ${spell.name}: a passage opens, ${cells.length * 5} ft deep.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}

/** Telekinesis: where the cast points, kept until its save is resolved (the hook `movedTo` reads it). */
const pendingMoves = new Map<string, Cell>();
export const setPendingMove = (casterId: string, at: Cell) => pendingMoves.set(casterId, { gx: Math.floor(at.gx), gy: Math.floor(at.gy) });

/** A failed save against Telekinesis: the creature goes to the pointed cell, if it is open floor within `ft` of it. */
export async function moveToPending(cid: string, ownerId: string, casterId: string, ft: number): Promise<void> {
  const to = pendingMoves.get(casterId);
  const fight = fightOf(cid, ownerId);
  const p = fight?.findParticipant(ownerId);
  const dungeon = fight && fightDungeon(cid, fight);
  const key = p && tokenKey(p);
  const at = key ? dungeon?.positions?.[key] : undefined;
  if (!to || !p || !dungeon?.positions || !key || !at || dungeon.cells[to.gy]?.[to.gx] !== 1) return;
  if (Math.max(Math.abs(to.gx - at.gx), Math.abs(to.gy - at.gy)) * 5 > ft) return;
  if (Object.entries(dungeon.positions).some(([k, c]) => k !== key && c.gx === to.gx && c.gy === to.gy)) return;
  dungeon.positions[key] = to;
  const { toDungeonOf } = await import('@/state.ts');
  toDungeonOf(cid, key).emit('token:moved', { tokenId: key, gx: to.gx, gy: to.gy });
}

/** Disintegrate at a wall of force: the whole wall goes, and its caster's concentration on it with it. */
export async function destroyForceWallAt(cid: string, casterId: string, at: Cell): Promise<void> {
  const dungeon = fightDungeon(cid, fightOf(cid, casterId)!);
  const cell = { gx: Math.floor(at.gx), gy: Math.floor(at.gy) };
  const wall = dungeon?.entities.find(e => e.raisedWall?.force && e.raisedWall.cells.some(c => c.gx === cell.gx && c.gy === cell.gy));
  if (!wall) return;
  const { breakConcentration, isConcentratingOn } = await import('@/combat/runtime/concentration.ts');
  if (await isConcentratingOn(cid, wall.raisedWall!.casterId, wall.name)) await breakConcentration(cid, wall.raisedWall!.casterId);
  else lowerWallsOf(cid, wall.raisedWall!.casterId, wall.name);
  void postChat(cid, { text: `The ${wall.name} crumbles to nothing.`, senderName: 'System', timestamp: Date.now() }, [casterId]);
}

/** The cells just outside a `side`-cell square centred on `c` (Forcecage's bars). */
function ring(c: Cell, side: number): Cell[] {
  const lo = -Math.floor(side / 2) - 1, hi = lo + side + 1;
  const out: Cell[] = [];
  for (let dx = lo; dx <= hi; dx++) for (let dy = lo; dy <= hi; dy++) if (dx === lo || dx === hi || dy === lo || dy === hi) out.push({ gx: c.gx + dx, gy: c.gy + dy });
  return out;
}

