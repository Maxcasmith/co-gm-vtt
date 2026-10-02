import type { SpellCombatMeta } from "./spells.ts";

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

