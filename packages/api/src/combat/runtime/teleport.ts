// Spells that teleport their caster (2024 Misty Step: "you teleport up to 30 feet to an unoccupied space you can see").
// The spell declares `teleportsCaster` and is aimed at a cell like a point area. Refused before anything is spent unless
// the cell is open floor, unoccupied, within range and in sight (walls and shut doors block). A teleport is not movement
// through the cells between: no Opportunity Attack, no onMove; what's on the landing cell still happens (a hazard's
// entry save, a trap), and grapples and bonds that the distance breaks end, as after any move.
import type { Spell } from 'shared';
import { closedDoorCells, hasLineOfSight } from 'shared';
import { dungeonOf, fightOf, toDungeonOf } from '@/state.ts';
import { saveDungeon } from '@/storage.ts';
import { triggerHazards } from '@/combat/runtime/hazards.ts';
import { syncMoverZones } from '@/combat/runtime/zones.ts';
import { endBrokenGrapples } from '@/combat/runtime/grapple.ts';
import { endBondsApart } from '@/combat/runtime/bond.ts';
import { checkDungeonProximity, updateFollowers } from '@/dungeon/runtime.ts';
import { rollDice } from '@/combat/dice.ts';

type Cell = { gx: number; gy: number };

/** Why the caster can't teleport to `at`, or undefined (also undefined for a spell that doesn't teleport). */
export function teleportBlocker(cid: string, casterName: string, spell: Spell, at: Cell | undefined): string | undefined {
  const t = spell.combat?.teleportsCaster;
  if (!t) return undefined;
  const dungeon = dungeonOf(cid, casterName);
  const from = dungeon?.positions?.[casterName];
  if (!dungeon || !from || !at) return `${spell.name} needs a space to step to.`;
  const to = { gx: Math.floor(at.gx), gy: Math.floor(at.gy) };
  const away = Math.max(Math.abs(to.gx - from.gx), Math.abs(to.gy - from.gy)) * 5;
  if (away > t.rangeFt) return `${spell.name} reaches ${t.rangeFt} ft — that space is ${away} ft away.`;
  if (dungeon.cells[to.gy]?.[to.gx] !== 1) return `${spell.name} needs open ground there.`;
  if (!t.blockedDamage && Object.entries(dungeon.positions ?? {}).some(([k, p]) => k !== casterName && p.gx === to.gx && p.gy === to.gy)) return `${spell.name} needs an unoccupied space.`;
  if (!t.unseen && !hasLineOfSight(dungeon.cells, from.gx, from.gy, to.gx, to.gy, closedDoorCells(dungeon))) return `You can't see that space — ${spell.name} needs one you can see.`;
  return undefined;
}

/** Puts one traveller's token on `to` and runs what landing there does. */
async function land(cid: string, id: string, key: string, to: Cell): Promise<void> {
  const dungeon = dungeonOf(cid, key);
  if (!dungeon) return;
  (dungeon.positions ??= {})[key] = to;
  toDungeonOf(cid, key).emit('token:moved', { tokenId: key, gx: to.gx, gy: to.gy, teleport: true });
  void saveDungeon(cid, dungeon);
  updateFollowers(cid, key, to.gx, to.gy);
  const fight = fightOf(cid, id);
  const me = fight?.findParticipant(id);
  if (fight && me) {
    await triggerHazards(cid, me, to, 'enter');
    await syncMoverZones(cid, id);
    await endBrokenGrapples(cid, fight);
  }
}

/** Moves the caster's token to `at` (checked by teleportBlocker first) and runs what landing there does. With
 * `bringsOne`, `companionId` (within 5 ft) lands on the nearest open cell beside it; with `blockedDamage`, an occupied
 * landing hurts every traveller and nobody moves. */
export async function teleportCaster(cid: string, casterId: string, casterName: string, at: Cell, spell?: Spell, companionId?: string): Promise<void> {
  const dungeon = dungeonOf(cid, casterName);
  if (!dungeon) return;
  const t = spell?.combat?.teleportsCaster;
  const to = { gx: Math.floor(at.gx), gy: Math.floor(at.gy) };
  const positions = dungeon.positions ??= {};
  const fight = fightOf(cid, casterId);
  const keyOf = (id: string) => { const p = fight?.findParticipant(id); return p ? (p.isPlayer ? p.name : p.id) : id; };
  const from = positions[casterName];
  const buddy = t?.bringsOne && companionId && companionId !== casterId && from && positions[keyOf(companionId)]
    && Math.max(Math.abs(positions[keyOf(companionId)]!.gx - from.gx), Math.abs(positions[keyOf(companionId)]!.gy - from.gy)) <= 1 ? companionId : undefined;
  const taken = (c: Cell, but: string[]) => Object.entries(positions).some(([k, p]) => !but.includes(k) && p.gx === c.gx && p.gy === c.gy);
  if (t?.blockedDamage && taken(to, [casterName])) {
    const { dealDamage } = await import('@/combat/ai/executor.ts');
    for (const id of [casterId, ...(buddy ? [buddy] : [])]) {
      const p = fight?.findParticipant(id);
      if (p) await dealDamage(cid, casterId, spell!.name, p, rollDice(t.blockedDamage), 'Force');
    }
    return;
  }
  await land(cid, casterId, casterName, to);
  if (buddy) {
    const ring = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]].map(([dx, dy]) => ({ gx: to.gx + dx!, gy: to.gy + dy! }));
    const spot = ring.find(c => dungeon.cells[c.gy]?.[c.gx] === 1 && !taken(c, [keyOf(buddy)]));
    if (spot) await land(cid, buddy, keyOf(buddy), spot);
  }
  await endBondsApart(cid);
  await checkDungeonProximity(cid, to.gx, to.gy, casterName); // landing: traps, rooms, aggro — as token:move does for a player
}
