import type { GroupColor, Hex, MapLocation, PlayerWorldMap, RoutePreview, Terrain } from 'shared';
import { createTerrain, findRoute, hexEquals, hexKey, hexNeighbours, hexToPixel, parseHexKey, pixelToHex, regionAt, type Route } from 'shared';

/** Hex size (centre to corner) in world pixels at zoom 1. */
export const HEX = 16;
export const MIN_ZOOM = 0.35;
export const MAX_ZOOM = 3;

export interface Camera { x: number; y: number; zoom: number }

const TERRAIN_COLOURS: Record<Terrain, string> = {
  plains: '#6f8f4e',
  hills: '#8a8a52',
  forest: '#3f6b3a',
  bog: '#556b4f',
  mountain: '#7d7468',
  water: '#3d6f96',
  road: '#6f8f4e', // a road hex is plains-coloured with a track drawn over it
};
const ROAD_COLOUR = '#c8ad7f';
const REGION_TINTS = ['rgba(201,168,76,0.10)', 'rgba(147,157,238,0.10)', 'rgba(79,209,224,0.08)', 'rgba(232,84,42,0.08)', 'rgba(224,95,176,0.08)', 'rgba(124,181,24,0.08)'];

/** Terrain + region per hex for one map state — noise is the slow part, so each hex is computed once. */
export function createHexInfo(map: PlayerWorldMap): (h: Hex) => { terrain: Terrain; region: string | null } {
  const terrainAt = createTerrain({ seed: map.seed, anchors: map.anchors, roads: map.roads });
  // regionAt only reads `locations`; the player map carries the visible ones.
  const state = { seed: map.seed, locations: map.locations, groupHexes: map.groupHexes, roads: map.roads };
  const cache = new Map<string, { terrain: Terrain; region: string | null }>();
  return h => {
    const k = hexKey(h);
    let info = cache.get(k);
    if (!info) {
      // ponytail: unbounded while panning one map state; cleared on every map update. Cap it if
      // someone pans far enough in one sitting for memory to matter.
      info = { terrain: terrainAt(h), region: regionAt(state, h) };
      cache.set(k, info);
    }
    return info;
  };
}

export type HexInfo = ReturnType<typeof createHexInfo>;

/** Cheapest route by travel hours over the cached terrain — the server re-checks the hours. */
export const planRoute = (info: HexInfo, from: Hex, to: Hex): Route | null => findRoute(h => info(h).terrain, from, to);

const toScreen = (cam: Camera, w: number, h: number, p: { x: number; y: number }) =>
  ({ x: (p.x - cam.x) * cam.zoom + w / 2, y: (p.y - cam.y) * cam.zoom + h / 2 });
const toWorld = (cam: Camera, w: number, h: number, sx: number, sy: number) =>
  ({ x: (sx - w / 2) / cam.zoom + cam.x, y: (sy - h / 2) / cam.zoom + cam.y });
export const hexAtScreen = (cam: Camera, w: number, h: number, sx: number, sy: number): Hex => {
  const p = toWorld(cam, w, h, sx, sy);
  return pixelToHex(p.x, p.y, HEX);
};

function hexPath(path: Path2D, cx: number, cy: number, r: number): void {
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
    if (i === 0) path.moveTo(x, y); else path.lineTo(x, y);
  }
  path.closePath();
}

/** The place drawn as a hex's pin: the outermost one there (the town, not the inn inside it). */
export function pinsByHex(map: PlayerWorldMap): Map<string, [string, MapLocation]> {
  const pins = new Map<string, [string, MapLocation]>();
  const entries = Object.entries(map.locations).filter(([, l]) => l.kind !== 'region');
  for (const [slug, l] of entries) {
    const parentHere = entries.some(([s, o]) => s === l.parent && hexEquals(o.hex, l.hex));
    if (!parentHere) pins.set(hexKey(l.hex), [slug, l]);
  }
  return pins;
}

// Dev toggle (DevModal, Shift+D) — region tints give away borders players haven't learned, so off by default.
let regionTintsShown = false;
export function setRegionTintsShown(on: boolean): void { regionTintsShown = on; }
export function isRegionTintsShown(): boolean { return regionTintsShown; }

export interface DrawInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  cam: Camera;
  map: PlayerWorldMap;
  info: HexInfo;
  pins: Map<string, [string, MapLocation]>;
  trackColours: Partial<Record<GroupColor, string>>;
  myTrack: GroupColor | undefined;
  previews: RoutePreview[];
  selected: string | null;
  hover: Hex | null;
  /** The clicked hex, outlined until its popup closes. */
  picked: Hex | null;
}

export function drawWorldMap(d: DrawInput): void {
  const { ctx, width, height, cam, map, info } = d;
  ctx.clearRect(0, 0, width, height);

  // Visible hex range: the axial bounding box of the four screen corners, plus a margin.
  const corners = [[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => hexAtScreen(cam, width, height, x!, y!));
  const qMin = Math.min(...corners.map(c => c.q)) - 2, qMax = Math.max(...corners.map(c => c.q)) + 2;
  const rMin = Math.min(...corners.map(c => c.r)) - 2, rMax = Math.max(...corners.map(c => c.r)) + 2;
  const r = HEX * cam.zoom;

  // One path per terrain colour and per region tint — a handful of fills instead of one per hex.
  const byTerrain = new Map<Terrain, Path2D>();
  const byRegion = new Map<string, Path2D>();
  const roads: Array<{ x: number; y: number; h: Hex }> = [];
  for (let q = qMin; q <= qMax; q++) {
    for (let rr = rMin; rr <= rMax; rr++) {
      const hex = { q, r: rr };
      const s = toScreen(cam, width, height, hexToPixel(hex, HEX));
      if (s.x < -r * 2 || s.x > width + r * 2 || s.y < -r * 2 || s.y > height + r * 2) continue;
      const { terrain, region } = info(hex);
      let p = byTerrain.get(terrain);
      if (!p) byTerrain.set(terrain, p = new Path2D());
      hexPath(p, s.x, s.y, r + 0.5); // +0.5 closes hairline seams between fills
      if (regionTintsShown && region && terrain !== 'water') {
        let rp = byRegion.get(region);
        if (!rp) byRegion.set(region, rp = new Path2D());
        hexPath(rp, s.x, s.y, r + 0.5);
      }
      if (terrain === 'road') roads.push({ ...s, h: hex });
    }
  }
  for (const [terrain, p] of byTerrain) { ctx.fillStyle = TERRAIN_COLOURS[terrain]; ctx.fill(p); }
  const regions = Object.entries(map.locations).filter(([, l]) => l.kind === 'region');
  const regionSlugs = regions.map(([s]) => s);
  for (const [slug, p] of byRegion) { ctx.fillStyle = REGION_TINTS[regionSlugs.indexOf(slug) % REGION_TINTS.length]!; ctx.fill(p); }

  // Hex grid lines only once hexes are big enough to read.
  if (cam.zoom >= 0.8) {
    const grid = new Path2D();
    for (const p of byTerrain.values()) grid.addPath(p);
    ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke(grid);
  }

  // Roads: a track from each road hex to its road or place neighbours.
  const joins = (h: Hex) => info(h).terrain === 'road' || d.pins.has(hexKey(h));
  ctx.strokeStyle = ROAD_COLOUR;
  ctx.lineWidth = Math.max(1.5, 3 * cam.zoom);
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const { x, y, h } of roads) {
    for (const n of hexNeighbours(h)) {
      if (!joins(n)) continue;
      const o = toScreen(cam, width, height, hexToPixel(n, HEX));
      ctx.moveTo(x, y);
      ctx.lineTo((x + o.x) / 2, (y + o.y) / 2);
    }
  }
  ctx.stroke();

  // Region names — large and faint, only when zoomed out enough to read as areas.
  if (cam.zoom < 1.4) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.round(14 + 10 * cam.zoom)}px Cinzel, serif`;
    ctx.fillStyle = 'rgba(240,235,222,0.55)';
    for (const [, region] of regions) {
      const s = toScreen(cam, width, height, hexToPixel(region.hex, HEX));
      // Above the region's heart, clear of any town pin standing on it.
      ctx.fillText(region.name.toUpperCase(), s.x, s.y - Math.max(36, r * 3));
    }
  }

  // Hover and picked-hex highlights.
  for (const [h, colour] of [[d.hover, 'rgba(240,235,222,0.8)'], [d.picked, '#c9a84c']] as const) {
    if (!h) continue;
    const s = toScreen(cam, width, height, hexToPixel(h, HEX));
    const p = new Path2D();
    hexPath(p, s.x, s.y, r);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    ctx.stroke(p);
  }

  // Route previews: my group's and any groupmate's, drawn through hex centres.
  for (const pv of d.previews) {
    if (!pv.hexes.length) continue;
    const start = map.groupHexes[pv.track];
    if (!start) continue;
    ctx.strokeStyle = d.trackColours[pv.track] ?? '#f0ebde';
    ctx.lineWidth = Math.max(2, 3 * cam.zoom);
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    [start, ...pv.hexes].forEach((h, i) => {
      const s = toScreen(cam, width, height, hexToPixel(h, HEX));
      if (i === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Pins. Sites only when zoomed in; labels once there's room.
  for (const [slug, l] of d.pins.values()) {
    if (l.kind === 'site' && cam.zoom < 0.9) continue;
    const s = toScreen(cam, width, height, hexToPixel(l.hex, HEX));
    if (s.x < -50 || s.x > width + 50 || s.y < -50 || s.y > height + 50) continue;
    const size = (l.kind === 'settlement' ? 6 : 4) * Math.max(0.8, cam.zoom);
    const visited = l.visitedAt !== undefined;
    ctx.beginPath();
    ctx.arc(s.x, s.y, size, 0, Math.PI * 2);
    ctx.fillStyle = visited ? '#c9a84c' : 'rgba(23,20,30,0.85)';
    ctx.fill();
    ctx.lineWidth = slug === d.selected ? 3 : 1.5;
    ctx.strokeStyle = slug === d.selected ? '#f0ebde' : '#c9a84c';
    ctx.stroke();
    if (cam.zoom >= 0.55 || l.known) {
      ctx.font = `${l.kind === 'settlement' ? 600 : 400} ${Math.round(11 + 2 * cam.zoom)}px Cinzel, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(14,12,16,0.8)';
      ctx.strokeText(l.name, s.x, s.y + size + 3);
      ctx.fillStyle = visited ? '#f0ebde' : '#ddd0bb';
      ctx.fillText(l.name, s.x, s.y + size + 3);
    }
  }

  // Party groups: a ring token per track, fanned out when several share a hex.
  const byHex = new Map<string, GroupColor[]>();
  for (const [track, h] of Object.entries(map.groupHexes) as Array<[GroupColor, Hex]>) {
    byHex.set(hexKey(h), [...(byHex.get(hexKey(h)) ?? []), track]);
  }
  for (const [k, tracks] of byHex) {
    const c = toScreen(cam, width, height, hexToPixel(parseHexKey(k), HEX));
    tracks.forEach((track, i) => {
      const off = tracks.length > 1 ? (i - (tracks.length - 1) / 2) * r * 0.7 : 0;
      ctx.beginPath();
      ctx.arc(c.x + off, c.y - r * 0.2, Math.max(5, r * 0.45), 0, Math.PI * 2);
      ctx.fillStyle = d.trackColours[track] ?? '#f0ebde';
      ctx.fill();
      ctx.lineWidth = track === d.myTrack ? 3 : 1.5;
      ctx.strokeStyle = '#0e0c10';
      ctx.stroke();
    });
  }
}
