import { randomUUID } from 'node:crypto';
import type { Dungeon, DungeonEntity } from 'shared';
import { dungeonOf, dungeonsIn } from '../../state.ts';
import { broadcastDungeon } from '../../dungeon/index.ts';
import { saveDungeon } from '../../storage.ts';

/**
 * Placed illusions (Minor Illusion, Silent Image): a labelled 'object' entity carrying `illusion`. The footprint is the spell's cube,
 * centred on the aimed cell; the DC is the caster's spell save DC frozen at cast time and never sent to clients.
 */

/** Top-left cell of a `cells`-wide square centred on the aimed point. */
function anchor(cells: number, at: number): number {
  return Math.floor(at) - Math.floor((cells - 1) / 2);
}

export function placeIllusion(cid: string, casterName: string, casterId: string, dc: number, spellName: string, cubeFt: number, originGx: number, originGy: number, moveRangeFt?: number): void {
  const dungeon = dungeonOf(cid, casterName);
  if (!dungeon) return;
  const cells = Math.max(1, Math.round(cubeFt / 5));
  const entity: DungeonEntity = {
    id: randomUUID(), type: 'object', x: anchor(cells, originGx), y: anchor(cells, originGy), name: spellName,
    discovered: true, placedBy: casterName, illusion: { seenBy: [], dc, casterId, moveRangeFt },
    ...(cells > 1 && { width: cells, height: cells }),
  };
  // "The illusion ends if you cast this spell again": the caster's earlier one of the same spell goes.
  dungeon.entities = [...dungeon.entities.filter(e => !(e.illusion && e.illusion.casterId === casterId && e.name === spellName)), entity];
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}

/** The spell ended (concentration lost or run out): the image goes with it. */
export function clearIllusionsOf(cid: string, casterId: string, spellName: string): void {
  for (const dungeon of dungeonsIn(cid)) {
    const kept = dungeon.entities.filter(e => !(e.illusion && e.illusion.casterId === casterId && e.name === spellName));
    if (kept.length === dungeon.entities.length) continue;
    dungeon.entities = kept;
    void saveDungeon(cid, dungeon);
    broadcastDungeon(cid, dungeon);
  }
}

/** Moves a placed illusion so it is centred on (gx, gy). Everyone who had seen through it still has. */
export function moveIllusion(cid: string, dungeon: Dungeon, entity: DungeonEntity, gx: number, gy: number): void {
  const cells = entity.width ?? 1;
  entity.x = anchor(cells, gx);
  entity.y = anchor(entity.height ?? cells, gy);
  void saveDungeon(cid, dungeon);
  broadcastDungeon(cid, dungeon);
}
