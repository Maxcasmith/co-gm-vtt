import type { GenreTone, GroupColor, Hex, MapLocation, PlayerWorldMap, RoutePreview, Terrain } from 'shared';
import { createTerrain, findRoute, type TerrainAt, islandChains, landmassOf, seaAnchors, hexEquals, hexKey, hexNeighbours, hexToPixel, parseHexKey, pixelToHex, regionAt, type Route } from 'shared';
import { toScreen, toWorld, type Camera } from './useMapCamera.ts';
import { PALETTES } from './terrainPalettes.ts';
import { drawCoast, drawMarks, drawRivers, drawShading, drawTimeOfDay, MARKS_FROM_R, shadeStep, type ArtHex } from './terrainArt.ts';
import { drawPoiIcon } from '../townMap/poiMarker.ts';

/** Hex size (centre to corner) in world pixels at zoom 1. */
export const HEX = 16;
export const MIN_ZOOM = 0.35;
export const MAX_ZOOM = 3;
/** Below this zoom hexes are too small to aim at: no grid, no hover highlight, no clicks. */
export const HEX_PICK_ZOOM = 0.8;


// Maps without a landmass have no heat map; their relief is guessed from the terrain.
const GUESSED_ELEVATION: Partial<Record<Terrain, number>> = { mountain: 0.8, hills: 0.55, water: 0 };
const REGION_TINTS = ['rgba(201,168,76,0.10)', 'rgba(147,157,238,0.10)', 'rgba(79,209,224,0.08)', 'rgba(232,84,42,0.08)', 'rgba(224,95,176,0.08)', 'rgba(124,181,24,0.08)'];

interface HexFacts {
  terrain: Terrain;
  /** What colours the hex: its terrain, or for a road the ground the road runs over. */
  ground: Terrain;
  /** Lies under snow (the climate's, never water). */
  snowy: boolean;
  region: string | null;
  /** 0 at the coast to 1 on the highest peaks. */
  elevation: number;
  /** Sea touching land. */
  shore: boolean;
  /** Hill-shading step (terrainArt) — fixed per map, so worked out once with the rest. */
  shade: number;
  /** River size on each edge, in hexNeighbours order (0 none, else 1–3). */
  rivers: number[];
  /** Springs at this hex's corners 0 and 1 (between directions i and i+1 — each corner is one hex's
   * 0 or 1, so drawn once): where a river begins. */
  springs: number[];
}

/** Terrain, region, elevation, shore, shading and rivers per hex for one map state — noise is the slow
 * part, so each hex is computed once. `terrainAt` is the map's own lookup, for routing. */
export function createHexInfo(map: PlayerWorldMap): ((h: Hex) => HexFacts) & { terrainAt: TerrainAt } {
  const landmass = map.world ? landmassOf(map.seed) : undefined;
  const terrainAt = createTerrain({ seed: map.seed, anchors: map.anchors, roads: map.roads, landmass, painted: map.painted, blank: map.blank, climate: map.climate });
  // regionAt only reads `locations`; the player map carries the visible ones.
  const state = { seed: map.seed, locations: map.locations, groupHexes: map.groupHexes, roads: map.roads };
  const heights = new Map<string, number>();
  const elevationAt = (h: Hex) => {
    const k = hexKey(h);
    let e = heights.get(k);
    if (e === undefined) heights.set(k, e = landmass ? landmass.sample(h).elevation : GUESSED_ELEVATION[terrainAt(h)] ?? 0.2);
    return e;
  };
  // A road laid over sea (a causeway) keeps the plain road colour, as before: no sea under a road.
  const groundUnder = (h: Hex): Terrain => { const t = terrainAt.under(h); return t === 'water' ? 'plains' : t; };
  const cache = new Map<string, HexFacts>();
  return Object.assign((h: Hex) => {
    const k = hexKey(h);
    let info = cache.get(k);
    if (!info) {
      // ponytail: unbounded while panning one map state; cleared on every map update. Cap it if
      // someone pans far enough in one sitting for memory to matter.
      const terrain = terrainAt(h), elevation = elevationAt(h);
      info = {
        terrain, ground: terrain === 'road' ? groundUnder(h) : terrain, snowy: terrainAt.snowy(h), region: regionAt(state, h), elevation,
        shore: terrain === 'water' && hexNeighbours(h).some(n => terrainAt(n) !== 'water'),
        // The light comes from the up-left (q, r−1); down-right is (q, r+1).
        shade: shadeStep(h, terrain, elevation, elevationAt({ q: h.q, r: h.r - 1 }), elevationAt({ q: h.q, r: h.r + 1 })),
        rivers: hexNeighbours(h).map(n => terrainAt.river(h, n)),
        springs: [],
      };
      // A river's head: the one corner with a single river edge, away from water. Rivers only merge
      // downstream to the sea, so any other lone end is a mouth (on the sea or a lake) — excluded.
      const ns = hexNeighbours(h);
      for (const i of [0, 1]) {
        const a = ns[i]!, b = ns[i + 1]!;
        if (terrain === 'water' || terrainAt(a) === 'water' || terrainAt(b) === 'water') continue;
        if ((info.rivers[i] ? 1 : 0) + (info.rivers[i + 1] ? 1 : 0) + (terrainAt.river(a, b) ? 1 : 0) === 1) info.springs.push(i);
      }
      cache.set(k, info);
    }
    return info;
  }, { terrainAt });
}

export type HexInfo = ReturnType<typeof createHexInfo>;

/** Cheapest route by travel hours over the cached terrain — the server re-checks the hours. */
export const planRoute = (info: HexInfo, from: Hex, to: Hex): Route | null => findRoute(info.terrainAt, from, to);

export const hexAtScreen = (cam: Camera, w: number, h: number, sx: number, sy: number): Hex => {
  const p = toWorld(cam, w, h, sx, sy);
  return pixelToHex(p.x, p.y, HEX);
};

// Pointy-top corner directions — hexPath runs a few times per hex per frame, so no trig in it.
const CORNERS = Array.from({ length: 6 }, (_, i) => [Math.cos((Math.PI / 180) * (60 * i - 30)), Math.sin((Math.PI / 180) * (60 * i - 30))] as const);
export function hexPath(path: Path2D, cx: number, cy: number, r: number): void {
  path.moveTo(cx + r * CORNERS[0]![0], cy + r * CORNERS[0]![1]);
  for (let i = 1; i < 6; i++) path.lineTo(cx + r * CORNERS[i]![0], cy + r * CORNERS[i]![1]);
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
  discoveryFlashes?: Array<{ hex: Hex; progress: number }>;
  partyPositions?: Partial<Record<GroupColor, { x: number; y: number }>>;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  cam: Camera;
  map: PlayerWorldMap;
  info: HexInfo;
  pins: Map<string, [string, MapLocation]>;
  trackColours: Partial<Record<GroupColor, string>>;
  myTrack: GroupColor | undefined;
  /** Tracks someone is standing on — an emptied group's hex stays in the map but gets no token. */
  occupiedTracks: ReadonlySet<GroupColor>;
  previews: RoutePreview[];
  selected: string | null;
  hover: Hex | null;
  /** The clicked hex, outlined until its popup closes. */
  picked: Hex | null;
  /** The campaign's tone (CampaignGenre.tone) — picks the map's palette. Standard when unknown. */
  tone?: GenreTone | undefined;
  /** In-world hour, 0–24 — dawn, dusk and night tint the land. Full day when unknown. */
  hour?: number | undefined;
}

export function drawWorldMap(d: DrawInput): void {
  const { ctx, width, height, cam, map, info } = d;
  const pal = PALETTES[d.tone ?? 'standard'];
  ctx.clearRect(0, 0, width, height);

  // Visible hex range: the axial bounding box of the four screen corners, plus a margin.
  const corners = [[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => hexAtScreen(cam, width, height, x!, y!));
  const qMin = Math.min(...corners.map(c => c.q)) - 2, qMax = Math.max(...corners.map(c => c.q)) + 2;
  const rMin = Math.min(...corners.map(c => c.r)) - 2, rMax = Math.max(...corners.map(c => c.r)) + 2;
  const r = HEX * cam.zoom;

  // One path per terrain colour and per region tint — a handful of fills instead of one per hex.
  const byColour = new Map<string, Path2D>();
  const byRegion = new Map<string, Path2D>();
  const roads: Array<{ x: number; y: number; h: Hex }> = [];
  const art: ArtHex[] = [], shores: ArtHex[] = [], shoreKeys = new Set<string>();
  for (let q = qMin; q <= qMax; q++) {
    for (let rr = rMin; rr <= rMax; rr++) {
      const hex = { q, r: rr };
      const s = toScreen(cam, width, height, hexToPixel(hex, HEX));
      if (s.x < -r * 2 || s.x > width + r * 2 || s.y < -r * 2 || s.y > height + r * 2) continue;
      const { terrain, ground, snowy, region, elevation, shore, shade } = info(hex);
      // A road is drawn over the ground it crosses: the hex takes that ground's colour, the track goes on top.
      const colour = shore ? pal.shallows : snowy && ground !== 'water' ? pal.snowy[ground] : pal.fill[ground];
      let p = byColour.get(colour);
      if (!p) byColour.set(colour, p = new Path2D());
      hexPath(p, s.x, s.y, r + 0.5); // +0.5 closes hairline seams between fills
      if (regionTintsShown && region && terrain !== 'water') {
        let rp = byRegion.get(region);
        if (!rp) byRegion.set(region, rp = new Path2D());
        hexPath(rp, s.x, s.y, r + 0.5);
      }
      if (terrain === 'road') roads.push({ ...s, h: hex });
      const a: ArtHex = { hex, x: s.x, y: s.y, terrain, snowy, elevation, shade, rivers: info(hex).rivers, springs: info(hex).springs };
      art.push(a);
      if (shore) { shores.push(a); shoreKeys.add(hexKey(hex)); }
    }
  }
  for (const [colour, p] of byColour) { ctx.fillStyle = colour; ctx.fill(p); }
  drawShading(ctx, pal, art, r, hexPath);
  const regions = Object.entries(map.locations).filter(([, l]) => l.kind === 'region');
  const regionSlugs = regions.map(([s]) => s);
  for (const [slug, p] of byRegion) { ctx.fillStyle = REGION_TINTS[regionSlugs.indexOf(slug) % REGION_TINTS.length]!; ctx.fill(p); }

  // Hex grid lines only once hexes are big enough to read.
  if (cam.zoom >= HEX_PICK_ZOOM) {
    const grid = new Path2D();
    for (const p of byColour.values()) grid.addPath(p);
    ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke(grid);
  }

  drawRivers(ctx, pal, art, r);
  drawCoast(ctx, pal, shores, r, cam.zoom, h => hexNeighbours(h).map(n => ({ ...toScreen(cam, width, height, hexToPixel(n, HEX)), land: info(n).terrain !== 'water' })));
  if (r >= MARKS_FROM_R) drawMarks(ctx, pal, art, r, shoreKeys);

  // Roads: a track from each road hex to its road or place neighbours.
  const joins = (h: Hex) => info(h).terrain === 'road' || d.pins.has(hexKey(h));
  ctx.strokeStyle = pal.road;
  ctx.lineWidth = Math.max(1.5, 3 * cam.zoom);
  ctx.lineCap = 'round';
  ctx.beginPath();
  // Where a road crosses a river it's a bridge: a short dark-edged deck over the water.
  const bridges = new Path2D();
  for (const { x, y, h } of roads) {
    const { rivers } = info(h);
    for (const [i, n] of hexNeighbours(h).entries()) {
      if (!joins(n)) continue;
      const o = toScreen(cam, width, height, hexToPixel(n, HEX));
      ctx.moveTo(x, y);
      ctx.lineTo((x + o.x) / 2, (y + o.y) / 2);
      if (rivers[i]) { bridges.moveTo(x + (o.x - x) * 0.38, y + (o.y - y) * 0.38); bridges.lineTo(x + (o.x - x) * 0.62, y + (o.y - y) * 0.62); }
    }
  }
  ctx.stroke();
  const roadWidth = ctx.lineWidth;
  ctx.lineCap = 'butt';
  ctx.strokeStyle = pal.coast;
  ctx.lineWidth = roadWidth * 2 + 2;
  ctx.stroke(bridges);
  ctx.strokeStyle = pal.road;
  ctx.lineWidth = roadWidth * 2;
  ctx.stroke(bridges);

  if (d.hour !== undefined) drawTimeOfDay(ctx, width, height, d.hour);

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

  // Seas and island chains, named (WorldInfo) — seas in italic over open water, islands smaller.
  if (map.world) {
    const land = landmassOf(map.seed);
    const spots = new Map([...islandChains(land), ...seaAnchors(land)].map(p => [p.id, p]));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [list, font, colour] of [
      [map.world.seas, `italic 600 ${Math.round(13 + 6 * cam.zoom)}px Cinzel, serif`, 'rgba(214,232,240,0.6)'],
      [map.world.islands, `600 ${Math.round(10 + 3 * cam.zoom)}px Cinzel, serif`, 'rgba(240,235,222,0.75)'],
    ] as const) {
      ctx.font = font;
      for (const place of list ?? []) {
        const spot = spots.get(place.id);
        if (!spot) continue;
        // Hex space to world pixels: hexSpace is hexToPixel at size 1/√3.
        const s = toScreen(cam, width, height, { x: spot.x * HEX * Math.sqrt(3), y: spot.y * HEX * Math.sqrt(3) });
        if (s.x < -200 || s.x > width + 200 || s.y < -50 || s.y > height + 50) continue;
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(14,12,16,0.45)';
        ctx.strokeText(place.name, s.x, s.y);
        ctx.fillStyle = colour;
        ctx.fillText(place.name, s.x, s.y);
      }
    }
  }

  // Hover and picked-hex highlights.
  for (const [h, colour] of [[cam.zoom >= HEX_PICK_ZOOM ? d.hover : null, 'rgba(240,235,222,0.8)'], [d.picked, '#c9a84c']] as const) {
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

  // One brief gold pulse on each newly discovered destination's actual hex.
  for (const flash of d.discoveryFlashes ?? []) {
    const at = toScreen(cam, width, height, hexToPixel(flash.hex, HEX));
    const path = new Path2D();
    hexPath(path, at.x, at.y, r);
    ctx.save();
    ctx.globalAlpha = Math.sin(Math.PI * flash.progress) * 0.7;
    ctx.fillStyle = '#ffe6a0';
    ctx.fill(path);
    ctx.strokeStyle = '#fff4cb';
    ctx.lineWidth = 3;
    ctx.stroke(path);
    ctx.restore();
  }

  // Pins. Sites only when zoomed in; labels once there's room.
  for (const [slug, l] of d.pins.values()) {
    if (l.kind === 'site' && cam.zoom < 0.9) continue;
    const s = toScreen(cam, width, height, hexToPixel(l.hex, HEX));
    if (s.x < -50 || s.x > width + 50 || s.y < -50 || s.y > height + 50) continue;
    const size = (l.kind === 'settlement' ? 6 : 4) * Math.max(0.8, cam.zoom);
    const visited = l.visitedAt !== undefined;
    // A point of interest out here is a landmark — free-form, so one standard marker for all, not a dot; it stays the
    // same once explored.
    if (l.poi) drawPoiIcon(ctx, 'landmark', { x: s.x, y: s.y - size }, Math.max(0.9, Math.min(1.6, cam.zoom)), slug === d.selected);
    else {
      ctx.beginPath();
      ctx.arc(s.x, s.y, size, 0, Math.PI * 2);
      ctx.fillStyle = visited ? '#c9a84c' : 'rgba(23,20,30,0.85)';
      ctx.fill();
      ctx.lineWidth = slug === d.selected ? 3 : 1.5;
      ctx.strokeStyle = slug === d.selected ? '#f0ebde' : '#c9a84c';
      ctx.stroke();
    }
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
    if (!d.occupiedTracks.has(track)) continue;
    byHex.set(hexKey(h), [...(byHex.get(hexKey(h)) ?? []), track]);
  }
  for (const [k, tracks] of byHex) {
    const c = toScreen(cam, width, height, hexToPixel(parseHexKey(k), HEX));
    tracks.forEach((track, i) => {
      const off = tracks.length > 1 ? (i - (tracks.length - 1) / 2) * r * 0.7 : 0;
      const at = d.partyPositions?.[track] ? toScreen(cam, width, height, d.partyPositions[track]!) : c;
      ctx.beginPath();
      ctx.arc(at.x + off, at.y - r * 0.2, Math.max(5, r * 0.45), 0, Math.PI * 2);
      ctx.fillStyle = d.trackColours[track] ?? '#f0ebde';
      ctx.fill();
      ctx.lineWidth = track === d.myTrack ? 3 : 1.5;
      ctx.strokeStyle = '#0e0c10';
      ctx.stroke();
    });
  }
}
