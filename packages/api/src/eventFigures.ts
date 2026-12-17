// Event figures: people a world event has standing outside a town place while its scene goes on (the Planning VDM's
// "outside", storyEvents/write.ts → figures:add / figures:remove, kept on WorldMapState.figures). On the town map each is
// an NPC token beside the place, drawn like a player's — no marker, nothing says "event": the party sees someone in the
// street and can go and look. Inside a house it stays theatre of the mind (the planner gives no one outside).
import type { TownGrid, TownMap, TownState, WorldMapState } from 'shared';
import { townCellOf, townNeighbours, townZoneAt } from 'shared';
import { readEntity, readEntityMeta } from './storage.ts';
import { npcMet } from './worldMap.ts';
import { npcLook } from './coGm/npcTokens.ts';
import { gridOf } from './townZones.ts';
import { hubOf } from './townMap.ts';
import { logError } from './logger.ts';

type Cell = { gx: number; gy: number };

/** `n` walkable street cells nearest `from`, nearest first, the same every time: never a door or a gate, never one in
 * `taken` (which it fills). Fewer when the street runs out. */
export function cellsNear(grid: TownGrid, from: Cell, n: number, taken: Set<string>): Cell[] {
  const key = (c: Cell) => `${c.gx},${c.gy}`;
  const out: Cell[] = [], seen = new Set([key(from)]), queue = [from];
  for (let i = 0; i < queue.length && out.length < n && i < 2000; i++) {
    const c = queue[i]!;
    if (grid.cells[c.gy]?.[c.gx] === 1 && !townZoneAt(grid, c.gx, c.gy) && !taken.has(key(c))) { out.push(c); taken.add(key(c)); }
    for (const nb of townNeighbours(c)) if (!seen.has(key(nb)) && grid.cells[nb.gy]?.[nb.gx] === 1) { seen.add(key(nb)); queue.push(nb); }
  }
  return out;
}

/** The figures standing in `settlement` now, as tokens: beside their place's door, named once the party has met them —
 * and the people a co-GM game's GM stood in its streets (coGm/npcTokens.ts), where they were put, the hidden ones left out. */
export async function townFigures(cid: string, map: WorldMapState, town: TownMap, settlement: string): Promise<NonNullable<TownState['figures']>> {
  try {
    // A room inside an inn stands them outside the inn.
    const here = (map.figures ?? []).map(f => ({ ...f, hub: hubOf(map, settlement, f.place) })).filter(f => f.hub);
    const stood = (town.npcs ?? []).filter(n => !n.hidden && !here.some(f => f.npcs.includes(n.slug)));
    if (!here.length && !stood.length) return [];
    const grid = gridOf(cid, town);
    const taken = new Set(Object.values(town.positions ?? {}).map(p => `${p.gx},${p.gy}`));
    const out: NonNullable<TownState['figures']> = [];
    for (const n of stood) {
      const look = await npcLook(cid, n.slug);
      if (!look) continue;
      const cell = townCellOf(grid, n);
      taken.add(`${cell.gx},${cell.gy}`);
      out.push({ name: look.known ? look.name : 'Someone', ...(look.portrait ? { portrait: look.portrait } : {}), ...cell });
    }
    for (const f of here) {
      const b = town.buildings.findIndex(x => x.place === f.hub);
      const door = grid.zones.find(z => z.kind === 'door' && z.building === b);
      if (!door) continue;
      const npcs = [...new Set(f.npcs)];
      const cells = cellsNear(grid, door, npcs.length, taken);
      for (const [i, slug] of npcs.entries()) {
        const cell = cells[i];
        if (!cell) break;
        const [md, meta] = await Promise.all([readEntity(cid, 'npc', slug), readEntityMeta(cid, 'npc', slug)]);
        const name = md && npcMet(md) ? md.match(/^# (.+)$/m)?.[1]?.trim() ?? 'Someone' : 'Someone';
        out.push({ name, ...(meta.portrait ? { portrait: meta.portrait } : {}), gx: cell.gx, gy: cell.gy });
      }
    }
    return out;
  } catch (err) {
    logError('townFigures', err);
    return [];
  }
}
