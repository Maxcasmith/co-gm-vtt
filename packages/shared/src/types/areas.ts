import type { SpellCombatMeta } from "./spells.ts";
import { footprint, heightGapFt, type CreatureSize } from "./combat.ts";

export type SpellArea = NonNullable<SpellCombatMeta["area"]>;

// ── AoE geometry (grid cells, 1 cell = 5ft) ─────────────────────────────────────
// Shared by the client (targeting preview, who is inside) and the server (which props an area reaches).
// Simplified templates: cone/line use a straight-triangle/rectangle approximation
// (5e"s "cone is as wide as it is long" rule of thumb) rather than exact arcs.

export function ft2cells(feet: number) { return feet / 5; }

// Slack added to every AoE boundary check, in grid cells. A token"s cell-center exactly on
// a shape"s edge is a coin-flip against float/pixel noise (e.g. aiming Acid Splash at the
// corner where 4 tokens meet); this tolerance makes near-edge hits land consistently instead
// of depending on sub-pixel cursor position.
const AOE_EDGE_TOLERANCE = 0.3;

export function inArea(
  area: SpellArea,
  originGx: number, originGy: number,
  dirGx: number, dirGy: number,
  tgx: number, tgy: number,
  isSelf: boolean,
): boolean {
  if (isSelf && Math.floor(tgx) === Math.floor(originGx) && Math.floor(tgy) === Math.floor(originGy)) return false;
  const dx = tgx - originGx;
  const dy = tgy - originGy;
  const sizeCells = ft2cells(area.size) + AOE_EDGE_TOLERANCE;
  switch (area.shape) {
    case "sphere":
    case "cylinder":
      return Math.hypot(dx, dy) <= sizeCells;
    case "emanation":
      // Grid-square emanation (e.g. Thunderclap "within 5 ft of you") fills every
      // surrounding square at that Chebyshev distance, not a circular sweep.
      return Math.max(Math.abs(dx), Math.abs(dy)) <= sizeCells;
    case "cube": {
      // A self-origin cube (e.g. Thunderwave) emanates from the caster"s edge toward the
      // aimed direction and rotates with the mouse, same as a cone/line — it does not
      // surround the caster. A point-placed cube (e.g. Fireball) stays a centered square.
      if (isSelf) {
        const len = Math.hypot(dirGx - originGx, dirGy - originGy) || 1;
        const ux = (dirGx - originGx) / len;
        const uy = (dirGy - originGy) / len;
        const forward = dx * ux + dy * uy;
        const perp = Math.abs(dx * uy - dy * ux);
        return forward >= -AOE_EDGE_TOLERANCE && forward <= sizeCells && perp <= sizeCells / 2;
      }
      const half = sizeCells / 2;
      return Math.abs(dx) <= half && Math.abs(dy) <= half;
    }
    case "line": {
      const len = Math.hypot(dirGx - originGx, dirGy - originGy) || 1;
      const ux = (dirGx - originGx) / len;
      const uy = (dirGy - originGy) / len;
      const forward = dx * ux + dy * uy;
      const perp = Math.abs(dx * uy - dy * ux);
      const widthCells = ft2cells(area.width ?? 5) + AOE_EDGE_TOLERANCE;
      return forward >= -AOE_EDGE_TOLERANCE && forward <= sizeCells && perp <= widthCells / 2;
    }
    case "cone": {
      const len = Math.hypot(dirGx - originGx, dirGy - originGy) || 1;
      const ux = (dirGx - originGx) / len;
      const uy = (dirGy - originGy) / len;
      const forward = dx * ux + dy * uy;
      const perp = Math.abs(dx * uy - dy * ux);
      return forward >= -AOE_EDGE_TOLERANCE && forward <= sizeCells && perp <= forward / 2 + AOE_EDGE_TOLERANCE;
    }
  }
}

/**
 * Where an AoE template currently sits: self-origin follows the caster and points at the
 * mouse (cone/line/cube rotation); point-origin follows the mouse, clamped to spell range.
 * A spell counts as self-origin whenever its range is Self, regardless of the area's own
 * `origin` tag — compendium data mistags several directional spells (e.g. Burning Hands)
 * as 'point', which would otherwise collapse the direction vector to zero and fill the
 * entire padded box.
 */
export function resolveAoeOrigin(
  area: SpellArea,
  playerPos: { gx: number; gy: number },
  mouse: { gx: number; gy: number } | null,
  rangeFeet: number,
): { originGx: number; originGy: number; dirGx: number; dirGy: number; isSelf: boolean } {
  const isSelf = area.origin === "self" || rangeFeet <= 0;
  if (isSelf) {
    const originGx = playerPos.gx + 0.5;
    const originGy = playerPos.gy + 0.5;
    const m = mouse ?? { gx: playerPos.gx + 1, gy: playerPos.gy };
    return { originGx, originGy, dirGx: m.gx, dirGy: m.gy, isSelf: true };
  }
  const rangeCells = ft2cells(rangeFeet);
  const m = mouse ?? { gx: playerPos.gx, gy: playerPos.gy };
  const dx = m.gx - playerPos.gx;
  const dy = m.gy - playerPos.gy;
  const dist = Math.hypot(dx, dy);
  const clamped = Number.isFinite(rangeCells) && dist > rangeCells && dist > 0
    ? { gx: playerPos.gx + (dx / dist) * rangeCells, gy: playerPos.gy + (dy / dist) * rangeCells }
    : m;
  return { originGx: clamped.gx, originGy: clamped.gy, dirGx: clamped.gx, dirGy: clamped.gy, isSelf: false };
}

/**
 * The cells something flying in a straight line from (x0,y0) toward (x1,y1) passes through, the start excluded: `maxCells`
 * of them, carried on past the aim point when it is nearer than that (a thrown object keeps going until it strikes something).
 */
export function straightLine(x0: number, y0: number, x1: number, y1: number, maxCells: number): { gx: number; gy: number }[] {
  const dx = x1 - x0, dy = y1 - y0;
  const n = Math.max(Math.abs(dx), Math.abs(dy));
  if (n === 0) return [];
  return Array.from({ length: maxCells }, (_, i) => ({ gx: Math.round(x0 + (dx * (i + 1)) / n), gy: Math.round(y0 + (dy * (i + 1)) / n) }));
}

/**
 * Whether a creature is caught: any cell of its space inside the template (a Large creature clipped at one corner is in).
 * `height` (Max, 2026-11-11: height counts) is the area's origin height — the ground for a point, the caster's for a shape
 * from themself — and the creature's. A sphere is round up and down too: its reach across shrinks with the height between.
 * Every other shape reaches as high as it is big (a cone 15 ft, a line its width).
 * ponytail: shapes other than the sphere are a column, not true 3D — a cone doesn't widen with height; upgrade if aiming up matters.
 */
export function creatureInArea(
  area: SpellArea,
  originGx: number, originGy: number,
  dirGx: number, dirGy: number,
  at: { gx: number; gy: number }, size: CreatureSize | undefined,
  isSelf: boolean,
  height?: { originElevFt: number; elevFt: number },
): boolean {
  const up = height ? heightGapFt(height.originElevFt, "Medium", height.elevFt, size) : 0;
  const tall = area.shape === "line" ? area.width ?? 5 : area.size;
  if (up > tall) return false;
  // A sphere: what's left of its radius at that height (gap 0 keeps the whole radius).
  const shape = area.shape === "sphere" && up > 0 ? { ...area, size: Math.sqrt(area.size ** 2 - up ** 2) } : area;
  return footprint(at, size).some(c => inArea(shape, originGx, originGy, dirGx, dirGy, c.gx + 0.5, c.gy + 0.5, isSelf));
}
