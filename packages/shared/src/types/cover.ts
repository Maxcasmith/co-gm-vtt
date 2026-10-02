import type { Dungeon } from "./dungeon.ts";
import { closedDoorCells } from "./dungeon.ts";
import { isTargetableObject, propCover } from "./objects.ts";

// Cover, 2024 PHB: Half Cover (+2 AC and Dexterity saves) when an obstacle blocks at least half of
// the target's space, Three-Quarters (+5) at three-quarters, Total when it is completely concealed
// (can't be targeted directly). A creature, friend or foe, is an obstacle but gives Half Cover at
// most; a prop gives whatever tier it was authored with (PropCover), Total included. Only the most protective degree applies. Pure grid geometry shared by the server (attack
// and save resolution) and the client (cover previews).

export type CoverDegree = "none" | "half" | "threeQuarters" | "total";

/** AC and Dexterity save bonus per degree. Total cover has no bonus: it removes the target as a direct target instead. */
export const COVER_BONUS: Record<CoverDegree, number> = { none: 0, half: 2, threeQuarters: 5, total: 0 };

const RANK: Record<CoverDegree, number> = { none: 0, half: 1, threeQuarters: 2, total: 3 };
export const moreProtective = (a: CoverDegree, b: CoverDegree): CoverDegree => (RANK[a] >= RANK[b] ? a : b);

// A 3x3 grid of points across the target's space (each ninth of it), so "blocked" has a fraction.
const SAMPLES = [1 / 6, 1 / 2, 5 / 6];
const STEPS_PER_CELL = 12;

/**
 * Whether the straight line from the origin cell's centre to a point (in cell units) passes through
 * a cell `blocked` reports, ignoring the origin's and the target's own cells.
 */
function lineBlocked(
  from: { gx: number; gy: number }, toX: number, toY: number, target: { gx: number; gy: number },
  blocked: (gx: number, gy: number) => boolean,
): boolean {
  const x0 = from.gx + 0.5, y0 = from.gy + 0.5;
  const steps = Math.max(1, Math.ceil(Math.hypot(toX - x0, toY - y0) * STEPS_PER_CELL));
  for (let i = 1; i < steps; i++) {
    const gx = Math.floor(x0 + ((toX - x0) * i) / steps);
    const gy = Math.floor(y0 + ((toY - y0) * i) / steps);
    if ((gx === from.gx && gy === from.gy) || (gx === target.gx && gy === target.gy)) continue;
    if (blocked(gx, gy)) return true;
  }
  return false;
}

const degreeFor = (blocked: number, total: number): CoverDegree =>
  blocked >= total ? "total" : blocked >= total * 0.75 ? "threeQuarters" : blocked >= total * 0.5 ? "half" : "none";

/**
 * Cover `target` has against an attack or effect that originates in the `origin` cell.
 * `hardBlocked` = walls and shut doors (any degree, Total included); `tallPropBlocked` = statues,
 * wardrobes, barriers (up to Three-Quarters — there is always a gap to see round; a prop that hides
 * everything is Total and goes in `hardBlocked`);
 * `lowPropBlocked` = waist-high furniture (Half at most — you can shoot over a table); `softBlocked`
 * = other creatures (Half at most).
 * Adjacent cells never have anything between them, so cover is none.
 */
export function coverBetween(
  origin: { gx: number; gy: number }, target: { gx: number; gy: number },
  hardBlocked: (gx: number, gy: number) => boolean,
  softBlocked: (gx: number, gy: number) => boolean = () => false,
  tallPropBlocked: (gx: number, gy: number) => boolean = () => false,
  lowPropBlocked: (gx: number, gy: number) => boolean = () => false,
): CoverDegree {
  const blockedSamples = (check: (gx: number, gy: number) => boolean): number => {
    let hit = 0;
    for (const sx of SAMPLES) for (const sy of SAMPLES) {
      if (lineBlocked(origin, target.gx + sx, target.gy + sy, target, check)) hit++;
    }
    return hit;
  };
  const total = SAMPLES.length * SAMPLES.length;
  let degree = degreeFor(blockedSamples(hardBlocked), total);
  if (degree === "total") return degree;
  const tall = degreeFor(blockedSamples(tallPropBlocked), total);
  degree = moreProtective(degree, tall === "total" ? "threeQuarters" : tall);
  const capHalf = (c: CoverDegree): CoverDegree => (c === "none" ? c : "half");
  degree = moreProtective(degree, capHalf(degreeFor(blockedSamples(lowPropBlocked), total)));
  if (blockedSamples(softBlocked) >= total * 0.5) degree = moreProtective(degree, "half");
  return degree;
}

export const COVER_LABEL: Record<Exclude<CoverDegree, "none">, string> = { half: "Half Cover", threeQuarters: "Three-Quarters Cover", total: "Total Cover" };

/**
 * Cover on a live map: walls and shut doors are hard obstacles, a shut grate (a door you can see
 * through) and any other creature are soft ones (Half at most), and props cover by footprint. One
 * definition for the server (attack and save resolution) and the client (the hit-chance preview), so
 * what the hover promises is what the roll uses. `creatureCells` = every other living combatant's cell.
 */
export function coverOnMap(
  dungeon: Pick<Dungeon, "cells" | "entities">, origin: { gx: number; gy: number }, target: { gx: number; gy: number },
  creatureCells: Iterable<{ gx: number; gy: number }>,
): CoverDegree {
  const cells = dungeon.cells;
  const asDungeon = dungeon as Dungeon;
  const sightDoors = closedDoorCells(asDungeon, { doorsOnly: true });
  const allDoors = closedDoorCells(asDungeon, { forMovement: true, doorsOnly: true });
  const creatures = new Set<string>();
  for (const c of creatureCells) creatures.add(`${c.gx},${c.gy}`);
  const tall = new Set<string>();
  const low = new Set<string>();
  const total = new Set<string>();
  for (const e of dungeon.entities) {
    if (!isTargetableObject(e)) continue;
    const tier = propCover(e);
    if (tier === "none") continue;
    const into = tier === "half" ? low : tier === "threeQuarters" ? tall : total;
    for (let dy = 0; dy < (e.height ?? 1); dy++) for (let dx = 0; dx < (e.width ?? 1); dx++) into.add(`${e.x + dx},${e.y + dy}`);
  }
  return coverBetween(
    origin, target,
    (gx, gy) => cells[gy]?.[gx] !== 1 || sightDoors.has(`${gx},${gy}`) || total.has(`${gx},${gy}`),
    (gx, gy) => creatures.has(`${gx},${gy}`) || (allDoors.has(`${gx},${gy}`) && !sightDoors.has(`${gx},${gy}`)),
    (gx, gy) => tall.has(`${gx},${gy}`),
    (gx, gy) => low.has(`${gx},${gy}`),
  );
}

/** "Half Cover +2" for the combat log; undefined when there's no cover (Total has no bonus, so just its name). */
export function coverNote(degree: CoverDegree | undefined): string | undefined {
  if (!degree || degree === "none") return undefined;
  return degree === "total" ? COVER_LABEL.total : `${COVER_LABEL[degree]} +${COVER_BONUS[degree]}`;
}
