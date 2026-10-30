import type { Dungeon, SenseKind } from 'shared';
import { darkestIllumination, illuminationAt } from 'shared';
import { CELL, DARKVISION_THRESHOLD } from './constants.ts';
import type { SenseCells, TokenDim, LightSourceCells } from './types.ts';

// Senses that only tell you "something's there," not what it looks like — 5e still blocks them by
// total cover (walls), and they don't grant real color vision, so they render exactly like
// darkvision: full-bright but monochrome, and only once it's actually dark (illum <= threshold;
// merely dim light needs no special sense at all). tremorsense's only difference from the other
// two is geometric (no wall-blocking — see useVision.ts), not how it renders here.
const LOW_LIGHT_KINDS: SenseKind[] = ['darkvision', 'blindsight', 'tremorsense'];
// Senses that see normally regardless of darkness — full color, no dimming, at any illum < 1
// (unlike the low-light group, there's no threshold: "see normally in darkness" means no
// degradation even in merely dim light, not just once it's pitch black).
const TRUE_SIGHT_KINDS: SenseKind[] = ['truesight', 'devilsSight'];

function hasAny(senses: SenseCells | null, kinds: SenseKind[]): boolean {
  return kinds.some(k => (senses?.[k]?.size ?? 0) > 0);
}

function coveredBy(senses: SenseCells | null, kinds: SenseKind[], gx: number, gy: number): boolean {
  const key = `${gx},${gy}`;
  return kinds.some(k => senses?.[k]?.has(key));
}

export interface LightingState {
  /** Ambient light at a cell, 0-1 — per room since rooms take daylight by their exposure (shared illuminationAt). */
  illumAt: (gx: number, gy: number) => number;
  /** The darkest any cell gets: 1 = nothing to draw. */
  darkest: number;
  /** True-sight-kind coverage exists and somewhere is at least dim (< 1) — no threshold gate, see TRUE_SIGHT_KINDS. */
  trueSightActive: boolean;
  /** Low-light-kind coverage exists and somewhere is actually dark (<= DARKVISION_THRESHOLD); each cell still checks its own light. */
  lowLightActive: boolean;
}

// Dev toggles (DevModal) — module-level like showPerfOverlay above; DevModal fires
// 'vtt:dev:redraw' after flipping either so the next draw picks it up immediately.
// lightingEnabled off: forces full-bright, no ground dimming/desaturation, regardless of dungeon
// illumination. darkvisionEnabled off: sense tiers (darkvision/blindsight/truesight/...) never
// activate, regardless of what the character has — dungeon illum still applies as normal.
let lightingEnabled = true;
let darkvisionEnabled = true;
export function setLightingEnabled(on: boolean): void {
  lightingEnabled = on;
}
export function isLightingEnabled(): boolean {
  return lightingEnabled;
}
export function setDarkvisionEnabled(on: boolean): void {
  darkvisionEnabled = on;
}
export function isDarkvisionEnabled(): boolean {
  return darkvisionEnabled;
}

/** Ambient light level + which sense tiers are actually doing anything this frame — shared by the ground overlay and every non-player token's per-draw filter below. */
export function computeLighting(dungeon: Dungeon | undefined, senses: SenseCells | null): LightingState {
  const lit = !lightingEnabled || !dungeon;
  const darkest = lit ? 1 : darkestIllumination(dungeon);
  return {
    illumAt: lit ? () => 1 : (gx, gy) => illuminationAt(dungeon, gx, gy),
    darkest,
    trueSightActive: darkvisionEnabled && darkest < 1 && hasAny(senses, TRUE_SIGHT_KINDS),
    lowLightActive: darkvisionEnabled && darkest <= DARKVISION_THRESHOLD && hasAny(senses, LOW_LIGHT_KINDS),
  };
}

function collectCells(target: Set<string>, senses: SenseCells | null, kinds: SenseKind[]): void {
  for (const kind of kinds) {
    const s = senses?.[kind];
    if (!s) continue;
    for (const key of s) target.add(key);
  }
}

interface LightingPathCache {
  litCells: Set<string> | null;
  senses: SenseCells | null;
  /** The dungeon's light inputs this cache was built for — illumination, daylight and the rooms they apply to. */
  dungeonLight: [number | undefined, number | undefined, Dungeon['rooms']];
  trueSightActive: boolean;
  lowLightActive: boolean;
  /** Cells a true-sight sense covers (full color, no darkness) and cells a low-light sense covers (dim where dark). */
  trueSightCells: Set<string>;
  lowLightCells: Set<string>;
  /** Low-light-sense cells in darkness and not lit, grid-local — the 'saturation' gray pass, see applyGroundLighting. */
  satPath: Path2D | null;
  /** Per-torch cells + distances for the per-cell erase — see buildSourceVignettes. */
  sourceVignettes: SourceVignette[] | null;
}

interface SourceVignette {
  /** This source's own wall-blocked lit cells, with Chebyshev cell distance from it. */
  cells: { gx: number; gy: number; d: number }[];
  /** Hard mechanical cutoff, in cells. */
  radius: number;
  /** Per-source phase so torches in the same room don't flicker in lockstep. */
  seed: number;
}

// How much a fading cell's brightness swings — two out-of-phase sines so the pulse doesn't read
// as a metronome, plus a per-cell phase so the fading cells don't pulse as one perfect ring.
// Up to ~±0.15 of full light.
function flicker(seed: number, gx: number, gy: number, now: number): number {
  return 0.075 * Math.sin(now / 220 + seed) + 0.04 * Math.sin(now / 97 + seed * 2.3) + 0.035 * Math.sin(now / 150 + gx * 3.1 + gy * 5.7);
}

function buildSourceVignettes(lightSources: LightSourceCells[] | null): SourceVignette[] | null {
  if (!lightSources?.length) return null;
  return lightSources.map(src => ({
    cells: [...src.cells].map(key => {
      const [gx, gy] = key.split(',').map(Number) as [number, number];
      return { gx, gy, d: Math.max(Math.abs(gx - src.gx), Math.abs(gy - src.gy)) };
    }),
    radius: src.radiusCells,
    seed: src.gx * 13 + src.gy * 7,
  }));
}

// How strongly a room's tint recolours its floor ('color' blend: its hue, the floor's own brightness). Tuning knob.
const TINT_ALPHA = 0.45;

// How many of a source's outermost lit cells fade toward dark. Tuning knob.
const LIGHT_FADE_CELLS = 2;

/**
 * How much darkness a source erases from a lit cell d cells away: all of it, except the outermost
 * LIGHT_FADE_CELLS rows inside the bright radius, which step down toward dark and flicker. Only
 * those rows ever change — nothing nearer the source, nothing past the mechanical cutoff.
 */
function eraseAmount(v: SourceVignette, gx: number, gy: number, d: number, now: number): number {
  const steady = v.radius - LIGHT_FADE_CELLS;
  if (d <= steady) return 1;
  const base = 1 - (d - steady) / (LIGHT_FADE_CELLS + 1);
  return Math.max(0, Math.min(1, base + flicker(v.seed, gx, gy, now)));
}

// Offscreen darkness layer — reused across frames, resized only when the viewport's cell count
// changes. Cleared every use. See applyGroundLighting.
let darkCtx: CanvasRenderingContext2D | null = null;
// Fraction of full darkness a darkvision-covered cell keeps. 0 = darkvision sees as if bright
// (torches inside its range have no visible effect), 1 = darkvision only desaturates. Tuning knob.
const DARKVISION_DIM = 0.5;
function darknessLayer(w: number, h: number): CanvasRenderingContext2D {
  if (!darkCtx) darkCtx = document.createElement('canvas').getContext('2d')!;
  const c = darkCtx.canvas;
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  else darkCtx.clearRect(0, 0, w, h);
  return darkCtx;
}

// litCells/senses are already memoized upstream (useVision.ts) — new references only when the
// player actually moves or the dungeon/species changes, not on every redraw. Rebuilding these
// paths from scratch every frame regardless was wasted work: reference-equal inputs reuse the
// cached paths, so a stationary attack sequence or a token drag (neither moves the player) skips
// re-walking every sensed cell each frame. (Rasterizing the evenodd fill itself still costs
// per-frame — Canvas.tsx's rAF-coalesced draw scheduling is what bounds that to once per frame
// instead of once per state change; see the draw effect there.)
let cache: LightingPathCache | null = null;

function buildCache(dungeon: Dungeon, litCells: Set<string> | null, lightSources: LightSourceCells[] | null, senses: SenseCells | null, state: LightingState): LightingPathCache {
  const { illumAt, darkest, trueSightActive, lowLightActive } = state;
  const sourceVignettes = darkest < 1 ? buildSourceVignettes(lightSources) : null;
  // Senses only — light sources aren't skipped in the darkness layer, they're erased out of it
  // afterward (see applyGroundLighting), so their falloff fades into whatever's already there
  // (darkvision-clear cells, another torch's light) instead of painting its own dark ring.
  const trueSightCells = new Set<string>();
  const lowLightCells = new Set<string>();
  if (trueSightActive) collectCells(trueSightCells, senses, TRUE_SIGHT_KINDS);
  if (lowLightActive) collectCells(lowLightCells, senses, LOW_LIGHT_KINDS);

  let satPath: Path2D | null = null;
  for (const key of lowLightCells) {
    // True sight overrides low-light on a cell a character senses both ways — full color wins. Merely dim
    // cells (a courtyard at dusk) need no sense and stay in color, as do lit ones.
    if (trueSightCells.has(key) || litCells?.has(key)) continue;
    const [gx, gy] = key.split(',').map(Number) as [number, number];
    if (illumAt(gx, gy) > DARKVISION_THRESHOLD) continue;
    satPath ??= new Path2D();
    satPath.rect(gx * CELL, gy * CELL, CELL, CELL);
  }

  return { litCells, senses, dungeonLight: [dungeon.illumination, dungeon.daylight, dungeon.rooms], trueSightActive, lowLightActive, trueSightCells, lowLightCells, satPath, sourceVignettes };
}

/** Darkness alpha over one cell: none where it's bright or a true-sight sense covers it, DARKVISION_DIM of it where a
 * low-light sense sees the dark "as if dim light", else 1 - its light. */
function cellDarkness(c: LightingPathCache, illumAt: LightingState['illumAt'], gx: number, gy: number): number {
  const v = illumAt(gx, gy);
  if (v >= 1) return 0;
  const key = `${gx},${gy}`;
  if (c.trueSightCells.has(key)) return 0;
  if (v <= DARKVISION_THRESHOLD && c.lowLightCells.has(key)) return (1 - v) * DARKVISION_DIM;
  return 1 - v;
}

/**
 * Dims/desaturates the ground layer (floor, walls, hazards, non-creature entity markers) already
 * painted into `ctx` — black at `1 - illumAt(cell)` alpha per cell not covered by a light source or
 * an active sense, skipping true-sight-covered cells entirely (full color, no pass at all) and
 * low-light-covered cells' darkening (they get a separate 'saturation'-composite gray pass instead,
 * so they read as monochrome rather than full color — 5e's "see in darkness as if dim light").
 * Ground only — token dimming is per-token, see tokenLightFilter.
 */
export function applyGroundLighting(
  ctx: CanvasRenderingContext2D,
  dungeon: Dungeon,
  cellSz: number, panX: number, panY: number,
  litCells: Set<string> | null, lightSources: LightSourceCells[] | null, senses: SenseCells | null,
  state: LightingState,
): void {
  const { illumAt, darkest, trueSightActive, lowLightActive } = state;

  const [illumination, daylight, rooms] = cache?.dungeonLight ?? [];
  if (!cache || cache.litCells !== litCells || cache.senses !== senses || illumination !== dungeon.illumination || daylight !== dungeon.daylight || rooms !== dungeon.rooms
    || cache.trueSightActive !== trueSightActive || cache.lowLightActive !== lowLightActive) {
    cache = buildCache(dungeon, litCells, lightSources, senses, state);
  }
  const zoom = cellSz / CELL;

  // A tinted room's light (a boss setback's): its hue washed over the floor before the dark goes on, so the dark still dims it.
  for (const room of dungeon.rooms) {
    if (!room.tint) continue;
    ctx.save();
    ctx.globalCompositeOperation = 'color';
    ctx.globalAlpha = TINT_ALPHA;
    ctx.fillStyle = room.tint;
    // The box less its notches (a shaped room's cut corners, where another room may sit).
    ctx.beginPath();
    ctx.rect(room.x * cellSz + panX, room.y * cellSz + panY, room.width * cellSz, room.height * cellSz);
    for (const n of room.notches ?? []) ctx.rect((room.x + n.x) * cellSz + panX, (room.y + n.y) * cellSz + panY, n.w * cellSz, n.h * cellSz);
    ctx.fill('evenodd');
    ctx.restore();
  }

  // Viewport crop, screen-space (before any translate/scale below) — the darkness layer covers only
  // these cells and satPath is clipped to them: both used to paint unbounded by pan/zoom (see the
  // perf report that traced lighting+darkvision-together cost to that).
  const canvasEl = ctx.canvas;
  const visX0 = Math.max(0, Math.floor(-panX / cellSz));
  const visY0 = Math.max(0, Math.floor(-panY / cellSz));
  const visX1 = Math.min(dungeon.width, Math.ceil((canvasEl.width - panX) / cellSz));
  const visY1 = Math.min(dungeon.height, Math.ceil((canvasEl.height - panY) / cellSz));
  const hasViewport = visX1 > visX0 && visY1 > visY0;

  // Darkness is one layer, and each light source *erases* alpha from it (destination-out) rather
  // than painting its own black falloff on top. A painted falloff darkened anything it touched —
  // darkvision-clear cells got a black ring around the torch with clear ground past it, and two
  // overlapping torches each darkened the other's lit area. Erasing can only ever remove darkness:
  // overlapping lights compound toward clear, and over already-clear cells there's nothing to erase.
  //
  // Grid-based: the layer is one pixel per visible cell (destination-out on the main canvas would
  // erase the map itself), each cell erased by its own eraseAmount, then upscaled over the
  // viewport with smoothing off so cells stay crisp squares. Tiny canvas, so near-free to rebuild
  // every flicker tick.
  if (darkest < 1 && hasViewport) {
    const cols = visX1 - visX0;
    const rows = visY1 - visY0;
    const layer = darknessLayer(cols, rows);
    // One pixel per cell, filled in runs of equal darkness along each row — a room is one light level,
    // so a row is a handful of runs. Darkvision sees darkness "as if dim light", not as if bright:
    // its cells keep a fraction of the dark, so a torch inside darkvision range still has darkness to
    // erase (otherwise its glow and flicker are invisible to a darkvision viewer).
    for (let y = 0; y < rows; y++) {
      let runStart = 0;
      let runAlpha = cellDarkness(cache, illumAt, visX0, visY0 + y);
      for (let x = 1; x <= cols; x++) {
        const a = x < cols ? cellDarkness(cache, illumAt, visX0 + x, visY0 + y) : -1;
        if (a === runAlpha) continue;
        if (runAlpha > 0) {
          layer.fillStyle = `rgba(0, 0, 0, ${runAlpha})`;
          layer.fillRect(runStart, y, x - runStart, 1);
        }
        runStart = x;
        runAlpha = a;
      }
    }

    if (cache.sourceVignettes) {
      const now = Date.now();
      layer.save();
      layer.globalCompositeOperation = 'destination-out';
      for (const v of cache.sourceVignettes) {
        for (const c of v.cells) {
          const x = c.gx - visX0, y = c.gy - visY0;
          if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
          const e = eraseAmount(v, c.gx, c.gy, c.d, now);
          if (e <= 0) continue;
          layer.globalAlpha = e;
          layer.fillRect(x, y, 1, 1);
        }
      }
      layer.restore();
    }

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(layer.canvas, visX0 * cellSz + panX, visY0 * cellSz + panY, cols * cellSz, rows * cellSz);
    ctx.restore();
  }

  if (cache.satPath && hasViewport) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(visX0 * cellSz + panX, visY0 * cellSz + panY, (visX1 - visX0) * cellSz, (visY1 - visY0) * cellSz);
    ctx.clip();
    ctx.globalCompositeOperation = 'saturation';
    ctx.fillStyle = 'rgb(128,128,128)';
    ctx.translate(panX, panY);
    ctx.scale(zoom, zoom);
    ctx.fill(cache.satPath);
    ctx.restore();
  }
}

/**
 * How a token standing at (gx,gy) should be dimmed: no dimming inside a real light source or an
 * active true-sight sense, grayscale + DARKVISION_DIM-dimmed inside an active low-light sense,
 * or brightness(illum) otherwise. brightness(illum) is the per-pixel equivalent of the ground's
 * black-alpha-over-at-(1-illum) trick (source-over black at alpha a over color c == c*(1-a) ==
 * c*illum), so a token standing in an unlit cell darkens the same amount its floor tile does. Own
 * token is the only one exempt — never calls this, see Canvas.tsx/drawScene.ts.
 *
 * Returns structured TokenDim, not a CSS filter string — see types.ts for why.
 */
export function tokenLightFilter(
  gx: number, gy: number,
  litCells: Set<string> | null, senses: SenseCells | null,
  state: LightingState,
): TokenDim {
  const { trueSightActive, lowLightActive } = state;
  const illum = state.illumAt(gx, gy);
  const key = `${gx},${gy}`;
  if (illum >= 1 || litCells?.has(key)) return {};
  if (trueSightActive && coveredBy(senses, TRUE_SIGHT_KINDS, gx, gy)) return {};
  if (lowLightActive && illum <= DARKVISION_THRESHOLD && coveredBy(senses, LOW_LIGHT_KINDS, gx, gy)) return { grayscale: true, brightness: 1 - (1 - illum) * DARKVISION_DIM };
  return { brightness: illum };
}
