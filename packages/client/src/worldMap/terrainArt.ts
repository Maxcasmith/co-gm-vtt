import { hexNeighbours, hexToPixel, type Hex, type Terrain } from 'shared';
import type { TerrainPalette } from './terrainPalettes.ts';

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
  /** Under snow: snowy marks for the same terrain (caps, snowbound pines, frozen pools, drifts). */
  snowy: boolean;
  /** 0 at the coast to 1 on the highest peaks. */
  elevation: number;
  /** shadeStep, cached with the hex's other facts. */
  shade: number;
  /** River size on each edge, in hexNeighbours order (0 none, else 1–3). */
  rivers: number[];
  /** Corners (0 or 1) where a river rises — HexFacts.springs. */
  springs: number[];
}

/** Deterministic 0–1 per hex and salt — marks sit in the same spot on every redraw. */
function hash(q: number, r: number, salt: number): number {
  let h = Math.imul(q, 374761393) ^ Math.imul(r, 668265263) ^ Math.imul(salt + 1, 1013904223);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ── Shading ──────────────────────────────────────────────────────────────────

const SHADE_STEPS = 3;
const shadeColour = (pal: TerrainPalette, step: number) => {
  const [r, g, b, a] = step < 0 ? pal.dark : pal.light;
  return `rgba(${r},${g},${b},${(a * Math.abs(step)).toFixed(3)})`;
};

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

export function drawShading(ctx: CanvasRenderingContext2D, pal: TerrainPalette, hexes: ArtHex[], r: number, hexPath: (p: Path2D, x: number, y: number, r: number) => void): void {
  const bySteps = new Map<number, Path2D>();
  for (const a of hexes) {
    const step = a.shade;
    if (!step) continue;
    let p = bySteps.get(step);
    if (!p) bySteps.set(step, p = new Path2D());
    hexPath(p, a.x, a.y, r + 0.5);
  }
  for (const [step, p] of bySteps) { ctx.fillStyle = shadeColour(pal, step); ctx.fill(p); }
}

// ── Time of day ──────────────────────────────────────────────────────────────

/** 0 by day to 1 at night, easing through dawn (5–7) and dusk (18–21) — timeOfDay's periods. */
function darkness(hour: number): number {
  if (hour >= 7 && hour < 18) return 0;
  if (hour >= 21 || hour < 5) return 1;
  return hour < 7 ? 1 - (hour - 5) / 2 : (hour - 18) / 3;
}

/** Night as a deep blue wash over the land, with a warm glow at the heart of dawn and dusk. Drawn under
 * pins and labels, so those stay readable. */
export function drawTimeOfDay(ctx: CanvasRenderingContext2D, width: number, height: number, hour: number): void {
  const dark = darkness(hour);
  if (dark <= 0) return;
  const glow = Math.sin(Math.PI * dark);
  if (glow > 0.01) { ctx.fillStyle = `rgba(255,128,64,${(0.14 * glow).toFixed(3)})`; ctx.fillRect(0, 0, width, height); }
  ctx.fillStyle = `rgba(10,16,44,${(0.5 * dark).toFixed(3)})`;
  ctx.fillRect(0, 0, width, height);
}

// ── Coastline ────────────────────────────────────────────────────────────────

/** A dark line along every edge where sea meets land. `neighbours` gives a hex's six with screen centres. */
export function drawCoast(ctx: CanvasRenderingContext2D, pal: TerrainPalette, shores: ArtHex[], r: number, zoom: number, neighbours: (h: Hex) => Array<{ x: number; y: number; land: boolean }>): void {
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
  ctx.strokeStyle = pal.coast;
  ctx.lineWidth = Math.max(1, 1.6 * zoom);
  ctx.lineCap = 'round';
  ctx.stroke(line);
}

// ── Rivers ───────────────────────────────────────────────────────────────────

// Each neighbour's offset from a hex's centre, at size 1. An edge's corners sit at the average of the
// three hex centres meeting there, so edge i runs between (o[i] + o[i-1]) / 3 and (o[i] + o[i+1]) / 3.
const OFFSETS = hexNeighbours({ q: 0, r: 0 }).map(d => hexToPixel(d, 1));
/** Width per river size at a 12.5px hex, and the least it's ever drawn at (px); a spring's radius likewise. */
const RIVER_WIDTH = [0, 1.3, 2.4, 3.8], RIVER_MIN = [0, 1.2, 2, 2.8], SPRING_R = 1.8, SPRING_MIN = 1.5;

/** Rivers along hex edges, wider downstream, each rising from a spring (a small pool). Each edge is drawn
 * from the side its first three directions point at, so once; joined lines with round ends read as one stream. */
export function drawRivers(ctx: CanvasRenderingContext2D, pal: TerrainPalette, hexes: ArtHex[], r: number): void {
  const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D()], springs = new Path2D();
  const sr = Math.max(SPRING_MIN, SPRING_R * r / 12.5);
  for (const a of hexes) {
    for (const i of a.springs) {
      const x = a.x + (OFFSETS[i]!.x + OFFSETS[i + 1]!.x) / 3 * r, y = a.y + (OFFSETS[i]!.y + OFFSETS[i + 1]!.y) / 3 * r;
      springs.moveTo(x + sr, y);
      springs.arc(x, y, sr, 0, Math.PI * 2);
    }
    for (let i = 0; i < 3; i++) {
      const size = a.rivers[i];
      if (!size) continue;
      const o = OFFSETS[i]!, p = OFFSETS[(i + 5) % 6]!, n = OFFSETS[i + 1]!;
      paths[size]!.moveTo(a.x + (o.x + p.x) / 3 * r, a.y + (o.y + p.y) / 3 * r);
      paths[size]!.lineTo(a.x + (o.x + n.x) / 3 * r, a.y + (o.y + n.y) / 3 * r);
    }
  }
  ctx.lineCap = 'round';
  ctx.strokeStyle = pal.river;
  for (let size = 1; size <= 3; size++) {
    ctx.lineWidth = Math.max(RIVER_MIN[size]!, RIVER_WIDTH[size]! * r / 12.5);
    ctx.stroke(paths[size]!);
  }
  ctx.fillStyle = pal.river;
  ctx.fill(springs);
}

// ── Terrain marks ────────────────────────────────────────────────────────────

/** Hex radius in screen pixels below which marks are skipped — too small to read, and costly. */
export const MARKS_FROM_R = 11;
const WAVES_FROM_R = 14;
/** Share of each terrain's hexes that get a mark — the rest are colour and shading only, so the marks
 * hint at the ground without carpeting it. */
const MARKED: Record<Terrain, number> = { mountain: 0.4, hills: 0.3, forest: 0.35, beach: 0.3, plains: 0.25, water: 0.16, bog: 0.4, desert: 0.3, road: 0 };

interface Layer { path: Path2D; fill?: string; stroke?: string; width?: number }

export function drawMarks(ctx: CanvasRenderingContext2D, { ink }: TerrainPalette, hexes: ArtHex[], r: number, shoreKeys: Set<string>): void {
  const layer = (fill?: string, stroke?: string, width = 1): Layer => ({ path: new Path2D(), fill, stroke, width });
  const L = {
    peakLit: layer(ink.peakLit), peakShade: layer(ink.peakShade), snow: layer(ink.snow), peakLine: layer(undefined, ink.peakLine, 1.1),
    hill: layer(ink.hillFill, ink.hillLine, 1.1), hillSnow: layer(ink.snow, ink.hillLine, 1.1),
    tree: layer(ink.tree, ink.treeLine, 0.8), treeLit: layer(ink.treeLit),
    puddle: layer(ink.puddle), ice: layer(ink.drift), glint: layer(undefined, ink.glint, 0.8), reed: layer(undefined, ink.reed, 1), cattail: layer(ink.cattail),
    sand: layer(ink.sand), grass: layer(undefined, ink.grass, 1),
    wave: layer(undefined, ink.wave, 1),
    drift: layer(undefined, ink.drift, 1), pine: layer(ink.pine), pineSnow: layer(ink.snow),
    duneShade: layer(ink.duneShade), duneLine: layer(undefined, ink.duneLine, 1),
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
          if (big || a.elevation > 0.72 || a.snowy) {
            const c = a.snowy ? 0.5 : 0.32;
            tri(L.snow.path, tx, ty, tx + (bx - w / 2 - tx) * c, ty + ht * c, tx + (bx + w / 2 - tx) * c, ty + ht * c);
          }
          L.peakLine.path.moveTo(bx - w / 2, by); L.peakLine.path.lineTo(tx, ty); L.peakLine.path.lineTo(bx + w / 2, by);
        }
        break;
      }
      case 'hills':
        for (const [dx, dy, k] of [[-3.5, 1.5, 1], [3.5, 2.5, 0.8]] as const) hump((a.snowy ? L.hillSnow : L.hill).path, a.x + jx + dx * s, a.y + jy + dy * s, 4.5 * k * s);
        break;
      case 'forest': {
        const n = 3 + Math.floor(h(4) * 2);
        for (let i = 0; i < n; i++) {
          const ang = (i / n) * Math.PI * 2 + h(5) * 6, rad = (i === 0 && n === 4 ? 0 : 5.5) * s;
          const tx = a.x + Math.cos(ang) * rad + jx * 0.5, ty = a.y + Math.sin(ang) * rad * 0.8 + jy * 0.5, tr = (2.6 + h(10 + i)) * s;
          if (a.snowy) { pine(L.pine.path, L.pineSnow.path, tx, ty + tr, tr * 2.6, tr * 1.7); continue; }
          circle(L.tree.path, tx, ty, tr);
          circle(L.treeLit.path, tx - tr * 0.3, ty - tr * 0.35, tr * 0.45);
        }
        break;
      }
      case 'bog':
        for (const [dx, dy, k] of [[-2.5, 2, 1], [4, -3, 0.65]] as const) {
          const px = a.x + jx * k + dx * s, py = a.y + jy * k + dy * s, rx = 4.8 * k * s, ry = 2 * k * s;
          ellipse((a.snowy ? L.ice : L.puddle).path, px, py, rx, ry);
          L.glint.path.moveTo(px - rx * 0.5, py - ry * 0.2); L.glint.path.lineTo(px + rx * 0.1, py - ry * 0.2);
        }
        for (const [dx, dy] of [[4, 3.5], [-5, -2.5], [6, -0.5]] as const) reeds(L.reed.path, L.cattail.path, a.x + dx * s + jx * 0.4, a.y + dy * s, 4 * s);
        break;
      case 'beach':
        if (a.snowy) { drifts(L.drift.path, a.x + jx, a.y + jy, s); break; }
        for (let i = 0; i < 6; i++) circle(L.sand.path, a.x + (h(20 + i) - 0.5) * r * 1.2, a.y + (h(30 + i) - 0.5) * r * 1.1, 0.75 * s);
        break;
      case 'plains':
        if (a.snowy) {
          // Wind-drift lines, and now and then a lone snowbound pine.
          drifts(L.drift.path, a.x + jx, a.y + jy, s);
          if (h(8) < 0.45) pine(L.pine.path, L.pineSnow.path, a.x - jx + 4 * s, a.y - jy + 3 * s, 7 * s, 4.5 * s);
          break;
        }
        for (const [dx, dy] of [[-3, 1], [3, -2]] as const) tuft(L.grass.path, a.x + jx + dx * s, a.y + jy + dy * s, 2 * s);
        break;
      case 'desert':
        // Dunes: a crest line with its lee side in shadow.
        for (const [dx, dy, k] of [[-3, 1.5, 1], [3.5, -2.5, 0.75]] as const) {
          const x = a.x + jx + dx * s, y = a.y + jy + dy * s, w = 6 * k * s, ht = 2.8 * k * s;
          L.duneShade.path.moveTo(x - w, y); L.duneShade.path.quadraticCurveTo(x - w * 0.2, y - ht * 2, x + w * 0.35, y - ht * 0.2);
          L.duneShade.path.quadraticCurveTo(x + w * 0.7, y + ht * 0.2, x + w, y); L.duneShade.path.closePath();
          L.duneLine.path.moveTo(x - w, y); L.duneLine.path.quadraticCurveTo(x - w * 0.2, y - ht * 2, x + w * 0.35, y - ht * 0.2);
        }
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
/** A pine standing on (x, y), its tip under snow. */
function pine(body: Path2D, tip: Path2D, x: number, y: number, ht: number, w: number) {
  tri(body, x - w / 2, y, x, y - ht, x + w / 2, y);
  tri(tip, x - w * 0.18, y - ht * 0.64, x, y - ht, x + w * 0.18, y - ht * 0.64);
}
function drifts(p: Path2D, x: number, y: number, s: number) {
  for (const [dx, dy, w] of [[-3, 3, 5], [3.5, -1.5, 4]] as const) wave(p, x + dx * s, y + dy * s, w * s * 0.6);
}
function tuft(p: Path2D, x: number, y: number, len: number) { p.moveTo(x - len * 0.5, y - len); p.lineTo(x, y); p.lineTo(x + len * 0.5, y - len); }
function wave(p: Path2D, x: number, y: number, w: number) {
  p.moveTo(x - w, y); p.quadraticCurveTo(x - w / 2, y - w * 0.6, x, y); p.quadraticCurveTo(x + w / 2, y - w * 0.6, x + w, y);
}
