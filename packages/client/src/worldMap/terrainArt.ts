import type { Hex, Terrain } from 'shared';

// The hex map's relief, drawn over the flat terrain fills: hill shading from the elevation heat map
// (lit from the north-west), a little per-hex colour drift, the coastline, and hand-drawn-style
// terrain marks (peaks, humps, trees, reeds) once hexes are big enough to read them. Every layer is
// batched into one path per colour, so it stays a few dozen fills however many hexes are on screen.

export interface ArtHex {
  hex: Hex;
  /** Screen centre. */
  x: number;
  y: number;
  terrain: Terrain;
  /** 0 at the coast to 1 on the highest peaks. */
  elevation: number;
  /** shadeStep, cached with the hex's other facts. */
  shade: number;
}

/** Deterministic 0–1 per hex and salt — marks sit in the same spot on every redraw. */
function hash(q: number, r: number, salt: number): number {
  let h = Math.imul(q, 374761393) ^ Math.imul(r, 668265263) ^ Math.imul(salt + 1, 1013904223);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ── Shading ──────────────────────────────────────────────────────────────────

const SHADE_STEPS = 3;
const shadeColour = (step: number) => step < 0 ? `rgba(18,14,10,${(0.1 * -step).toFixed(2)})` : `rgba(255,244,214,${(0.075 * step).toFixed(2)})`;

/** −SHADE_STEPS (deep shadow) to +SHADE_STEPS (full sun) for one hex, from its elevation and that
 * of the hexes up-left (towards the light) and down-right of it. */
export function shadeStep(hex: Hex, terrain: Terrain, elevation: number, towardLight: number, awayFromLight: number): number {
  const drift = (hash(hex.q, hex.r, 0) - 0.5) * 0.3;
  if (terrain === 'water') return Math.round(drift * 0.6 * SHADE_STEPS);
  // Ground rising to the south-east faces the light; ~0.15 is a steep step between neighbours.
  const slope = (awayFromLight - towardLight) / 0.15;
  const altitude = (elevation - 0.3) * 0.8;
  return Math.round(Math.max(-1, Math.min(1, slope + altitude + drift)) * SHADE_STEPS);
}

export function drawShading(ctx: CanvasRenderingContext2D, hexes: ArtHex[], r: number, hexPath: (p: Path2D, x: number, y: number, r: number) => void): void {
  const bySteps = new Map<number, Path2D>();
  for (const a of hexes) {
    const step = a.shade;
    if (!step) continue;
    let p = bySteps.get(step);
    if (!p) bySteps.set(step, p = new Path2D());
    hexPath(p, a.x, a.y, r + 0.5);
  }
  for (const [step, p] of bySteps) { ctx.fillStyle = shadeColour(step); ctx.fill(p); }
}

// ── Coastline ────────────────────────────────────────────────────────────────

/** A dark line along every edge where sea meets land. `neighbours` gives a hex's six with screen centres. */
export function drawCoast(ctx: CanvasRenderingContext2D, shores: ArtHex[], r: number, zoom: number, neighbours: (h: Hex) => Array<{ x: number; y: number; land: boolean }>): void {
  const line = new Path2D();
  for (const a of shores) {
    for (const n of neighbours(a.hex)) {
      if (!n.land) continue;
      // Pointy-top hex: the edge facing a neighbour spans the corners 30° either side of it.
      const t = Math.atan2(n.y - a.y, n.x - a.x), off = Math.PI / 6;
      line.moveTo(a.x + r * Math.cos(t - off), a.y + r * Math.sin(t - off));
      line.lineTo(a.x + r * Math.cos(t + off), a.y + r * Math.sin(t + off));
    }
  }
  ctx.strokeStyle = 'rgba(28,24,18,0.6)';
  ctx.lineWidth = Math.max(1, 1.6 * zoom);
  ctx.lineCap = 'round';
  ctx.stroke(line);
}

// ── Terrain marks ────────────────────────────────────────────────────────────

/** Hex radius in screen pixels below which marks are skipped — too small to read, and costly. */
export const MARKS_FROM_R = 11;
const WAVES_FROM_R = 14;
/** Share of each terrain's hexes that get a mark — the rest are colour and shading only, so the marks
 * hint at the ground without carpeting it. */
const MARKED: Record<Terrain, number> = { mountain: 0.4, hills: 0.3, forest: 0.35, beach: 0.3, plains: 0.25, water: 0.16, bog: 0.4, road: 0 };

interface Layer { path: Path2D; fill?: string; stroke?: string; width?: number }

export function drawMarks(ctx: CanvasRenderingContext2D, hexes: ArtHex[], r: number, shoreKeys: Set<string>): void {
  const layer = (fill?: string, stroke?: string, width = 1): Layer => ({ path: new Path2D(), fill, stroke, width });
  const L = {
    peakLit: layer('#a99f8f'), peakShade: layer('#5b5348'), snow: layer('#ece8df'), peakLine: layer(undefined, '#352f28', 1.1),
    hill: layer('#9d9b5f', '#57542f', 1.1),
    tree: layer('#2e5429', '#1c3519', 0.8), treeLit: layer('#4e7c43'),
    puddle: layer('#3a5753'), glint: layer(undefined, 'rgba(196,222,218,0.45)', 0.8), reed: layer(undefined, '#33442c', 1), cattail: layer('#4a3826'),
    sand: layer('rgba(140,118,78,0.55)'), grass: layer(undefined, 'rgba(52,74,36,0.55)', 1),
    wave: layer(undefined, 'rgba(225,238,248,0.35)', 1),
  };
  const s = r / 12.5; // marks drawn at their size for a 12.5px hex, scaled

  for (const a of hexes) {
    const { q, r: rr } = a.hex, h = (salt: number) => hash(q, rr, salt);
    if (h(6) >= MARKED[a.terrain]) continue;
    const jx = (h(1) - 0.5) * r * 0.25, jy = (h(2) - 0.5) * r * 0.2;
    switch (a.terrain) {
      case 'mountain': {
        // The highest ground gets one big snow-capped peak, the rest a pair.
        const big = a.elevation > 0.8;
        const peaks = big ? [{ dx: 0, dy: 0, k: 1.15 }] : [{ dx: -3.5, dy: 1, k: 0.95 }, { dx: 4, dy: 2.5, k: 0.7 }];
        for (const p of peaks) {
          const w = 13 * p.k * s, ht = 13 * p.k * s;
          const bx = a.x + jx + p.dx * s, by = a.y + jy + p.dy * s + ht / 2;
          const tx = bx + (h(3) - 0.5) * w * 0.3, ty = by - ht;
          tri(L.peakLit.path, bx - w / 2, by, tx, ty, tx + w * 0.08, by);
          tri(L.peakShade.path, tx, ty, bx + w / 2, by, tx + w * 0.08, by);
          if (big || a.elevation > 0.72) {
            const c = 0.32;
            tri(L.snow.path, tx, ty, tx + (bx - w / 2 - tx) * c, ty + ht * c, tx + (bx + w / 2 - tx) * c, ty + ht * c);
          }
          L.peakLine.path.moveTo(bx - w / 2, by); L.peakLine.path.lineTo(tx, ty); L.peakLine.path.lineTo(bx + w / 2, by);
        }
        break;
      }
      case 'hills':
        for (const [dx, dy, k] of [[-3.5, 1.5, 1], [3.5, 2.5, 0.8]] as const) hump(L.hill.path, a.x + jx + dx * s, a.y + jy + dy * s, 4.5 * k * s);
        break;
      case 'forest': {
        const n = 3 + Math.floor(h(4) * 2);
        for (let i = 0; i < n; i++) {
          const ang = (i / n) * Math.PI * 2 + h(5) * 6, rad = (i === 0 && n === 4 ? 0 : 5.5) * s;
          const tx = a.x + Math.cos(ang) * rad + jx * 0.5, ty = a.y + Math.sin(ang) * rad * 0.8 + jy * 0.5, tr = (2.6 + h(10 + i)) * s;
          circle(L.tree.path, tx, ty, tr);
          circle(L.treeLit.path, tx - tr * 0.3, ty - tr * 0.35, tr * 0.45);
        }
        break;
      }
      case 'bog':
        for (const [dx, dy, k] of [[-2.5, 2, 1], [4, -3, 0.65]] as const) {
          const px = a.x + jx * k + dx * s, py = a.y + jy * k + dy * s, rx = 4.8 * k * s, ry = 2 * k * s;
          ellipse(L.puddle.path, px, py, rx, ry);
          L.glint.path.moveTo(px - rx * 0.5, py - ry * 0.2); L.glint.path.lineTo(px + rx * 0.1, py - ry * 0.2);
        }
        for (const [dx, dy] of [[4, 3.5], [-5, -2.5], [6, -0.5]] as const) reeds(L.reed.path, L.cattail.path, a.x + dx * s + jx * 0.4, a.y + dy * s, 4 * s);
        break;
      case 'beach':
        for (let i = 0; i < 6; i++) circle(L.sand.path, a.x + (h(20 + i) - 0.5) * r * 1.2, a.y + (h(30 + i) - 0.5) * r * 1.1, 0.75 * s);
        break;
      case 'plains':
        for (const [dx, dy] of [[-3, 1], [3, -2]] as const) tuft(L.grass.path, a.x + jx + dx * s, a.y + jy + dy * s, 2 * s);
        break;
      case 'water':
        if (r >= WAVES_FROM_R && !shoreKeys.has(`${q},${rr}`)) wave(L.wave.path, a.x + jx, a.y + jy, 3 * s);
        break;
    }
  }

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const l of Object.values(L)) {
    if (l.fill) { ctx.fillStyle = l.fill; ctx.fill(l.path); }
    if (l.stroke) { ctx.strokeStyle = l.stroke; ctx.lineWidth = Math.max(0.8, (l.width ?? 1) * s); ctx.stroke(l.path); }
  }
}

function tri(p: Path2D, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) {
  p.moveTo(x1, y1); p.lineTo(x2, y2); p.lineTo(x3, y3); p.closePath();
}
function circle(p: Path2D, x: number, y: number, rad: number) { p.moveTo(x + rad, y); p.arc(x, y, rad, 0, Math.PI * 2); }
function ellipse(p: Path2D, x: number, y: number, rx: number, ry: number) { p.moveTo(x + rx, y); p.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); }
/** A rounded hill: the top half of a squashed circle, base line included so it fills. */
function hump(p: Path2D, x: number, y: number, rad: number) { p.moveTo(x - rad, y); p.ellipse(x, y, rad, rad * 0.75, 0, Math.PI, Math.PI * 2); p.closePath(); }
/** Three loose stems leaning apart, the middle one topped with a cattail head. */
function reeds(stems: Path2D, heads: Path2D, x: number, y: number, len: number) {
  for (const dx of [-1, 0, 1]) { stems.moveTo(x + dx * len * 0.22, y); stems.lineTo(x + dx * len * 0.42, y - len * (dx ? 0.75 : 1)); }
  ellipse(heads, x, y - len * 0.95, len * 0.12, len * 0.26);
}
function tuft(p: Path2D, x: number, y: number, len: number) { p.moveTo(x - len * 0.5, y - len); p.lineTo(x, y); p.lineTo(x + len * 0.5, y - len); }
function wave(p: Path2D, x: number, y: number, w: number) {
  p.moveTo(x - w, y); p.quadraticCurveTo(x - w / 2, y - w * 0.6, x, y); p.quadraticCurveTo(x + w / 2, y - w * 0.6, x + w, y);
}
