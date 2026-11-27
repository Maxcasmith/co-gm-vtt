import { useEffect, useMemo, useState, type RefObject } from 'react';
import type { DungeonRoom, EnvironmentVfx } from 'shared';
import { inRoom, roomVfx } from 'shared';
import { CELL } from './constants.ts';

type Point = { x: number; y: number };

/** How long a sky change crossfades — the old weather thins out as the new one thickens, never a pop. */
const FADE_MS = 2500;
const NO_SKY: EnvironmentVfx[] = [];

type Fade = { from: EnvironmentVfx[]; to: EnvironmentVfx[]; at: number };

/** The sky being faded out and the one fading in, since the last change. Mount shows the sky at once (at = 0). */
function useSkyFade(effects: EnvironmentVfx[]): Fade {
  const [fade, setFade] = useState<Fade>({ from: [], to: effects, at: 0 });
  useEffect(() => {
    setFade(f => f.to === effects ? f : { from: f.to, to: effects, at: performance.now() });
    const done = setTimeout(() => setFade(f => f.from.length ? { ...f, from: [] } : f), FADE_MS);
    return () => clearTimeout(done);
  }, [effects]);
  return fade;
}

/** Both skies at time `now` (ms), each scaled by how far the fade has run. */
function fadedAt({ from, to, at }: Fade, now: number): EnvironmentVfx[] {
  const k = Math.min(1, (now - at) / FADE_MS);
  if (k >= 1) return to;
  return [...from.map(fx => ({ ...fx, opacity: fx.opacity * (1 - k) })), ...to.map(fx => ({ ...fx, opacity: fx.opacity * k }))];
}

/**
 * Room weather (rain, snow, fog, embers, motes), seen in depth from a camera over the screen centre — its own canvas just above the map, so the map never has to redraw per frame for it.
 * Clipped to each room (fading out through its doorways — see edgeMask) and to the sight polygon (nothing shows through fog-of-war), and its rAF loop runs only while
 * a room with weather is in sight: a dry map costs nothing. Every particle's position is a pure function of time and
 * its index, so there's no per-particle state to step or allocate.
 */
export function useEnvironmentVfx(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  mapRef: RefObject<HTMLCanvasElement | null>,
  rooms: DungeonRoom[] | undefined,
  /** The campaign's sky (shared climate.ts skyAt), drawn in every open room as well as its own air. */
  weather: EnvironmentVfx[],
  cells: number[][] | undefined,
  visiblePolygon: Point[] | null,
  panRef: { readonly current: Point },
  zoomRef: { readonly current: number },
  active: boolean,
) {
  const fade = useSkyFade(weather);
  const anySky = useMemo(() => [...fade.from, ...fade.to], [fade]);
  const wet = useMemo(() => (rooms ?? []).filter(r => roomVfx(r, anySky).length), [rooms, anySky]);
  // Only rooms the sight polygon can reach — decided per React change (a step, a door), never per frame.
  const inSight = useMemo(() => {
    if (!visiblePolygon) return wet;
    const xs = visiblePolygon.map(p => p.x), ys = visiblePolygon.map(p => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    return wet.filter(r => r.x - 1 < x1 && r.x + r.width + 1 > x0 && r.y - 1 < y1 && r.y + r.height + 1 > y0); // +1: the fade band
  }, [wet, visiblePolygon]);

  const draw = useMemo(() => !active || !cells || !inSight.length ? null : (ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => {
    const rect = mapRef.current?.getBoundingClientRect();
    const view = { panX: (rect?.left ?? 0) + panRef.current.x, panY: (rect?.top ?? 0) + panRef.current.y, zoom: zoomRef.current };
    drawEnvironmentVfx(ctx, inSight, fadedAt(fade, t * 1000), cells, visiblePolygon, view, w, h, t);
  }, [mapRef, panRef, zoomRef, active, cells, inSight, fade, visiblePolygon]);
  useAnimatedCanvas(canvasRef, draw);
}

/**
 * Weather over a whole map that has no rooms (the world map, a town): the same effects across the full canvas, seen
 * through the same camera over the screen centre. Pinned to the screen, not the map — it's the sky over the view.
 * No effects = no loop.
 */
export function useScreenVfx(canvasRef: RefObject<HTMLCanvasElement | null>, effects: EnvironmentVfx[] | undefined) {
  const fade = useSkyFade(effects ?? NO_SKY);
  const draw = useMemo(() => !fade.to.length && !fade.from.length ? null : (ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => {
    const area: Area = { x: 0, y: 0, w, h, cells: (w * h) / (CELL * CELL), zoom: 1, t, cx: w / 2, cy: h / 2 };
    for (const fx of fadedAt(fade, t * 1000)) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.save();
      // Pale rain needs a dark edge to remain visible over town parchment and snowy ground.
      if (fx.kind === 'rain') {
        ctx.shadowColor = 'rgba(15, 25, 40, 0.65)';
        ctx.shadowOffsetX = 1;
        ctx.shadowOffsetY = 1;
      }
      // Room-sized banks become sparse at viewport sizes because their count is capped.
      // Enlarge them with the viewport so fog still overlaps across the whole map.
      const fogZoom = Math.max(1, Math.sqrt(w * h / (1280 * 720)));
      DRAW[fx.kind](ctx, fx, fx.kind === 'fog' ? { ...area, zoom: fogZoom } : area);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }, [fade]);
  useAnimatedCanvas(canvasRef, draw);
}

/** Runs `draw` on `canvasRef` every animation frame (cleared first, sized to its element) — or clears it and idles when there's nothing to draw. */
function useAnimatedCanvas(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  draw: ((ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => void) | null,
) {
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const clear = () => ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!draw) { clear(); return; }
    let raf = requestAnimationFrame(function tick(now) {
      if (canvas.width !== canvas.offsetWidth) canvas.width = canvas.offsetWidth;
      if (canvas.height !== canvas.offsetHeight) canvas.height = canvas.offsetHeight;
      clear();
      draw(ctx, canvas.width, canvas.height, now / 1000);
      raf = requestAnimationFrame(tick);
    });
    return () => { cancelAnimationFrame(raf); clear(); };
  }, [canvasRef, draw]);
}

/** Cheap deterministic 0-1 noise per (index, channel) — places each particle without storing it. */
const rand = (i: number, k: number) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };
/** Wrap v into [0, m). */
const wrap = (v: number, m: number) => ((v % m) + m) % m;

function drawEnvironmentVfx(
  ctx: CanvasRenderingContext2D, rooms: DungeonRoom[], weather: EnvironmentVfx[], cells: number[][], polygon: Point[] | null,
  view: { panX: number; panY: number; zoom: number }, w: number, h: number, t: number,
) {
  const cellSz = CELL * view.zoom;
  const s = scratchFor(w, h);
  ctx.save();
  if (polygon?.length) {
    ctx.beginPath();
    polygon.forEach((p, i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, p.x * cellSz + view.panX, p.y * cellSz + view.panY));
    ctx.clip();
  }
  for (const room of rooms) {
    // The room plus a one-cell band all round — the band is where it fades out through doorways and open seams.
    const x = (room.x - 1) * cellSz + view.panX, y = (room.y - 1) * cellSz + view.panY;
    const rw = (room.width + 2) * cellSz, rh = (room.height + 2) * cellSz;
    if (x > w || y > h || x + rw < 0 || y + rh < 0) continue; // off screen
    // Drawn on the scratch canvas, cut down by the room's edge mask, then copied across.
    s.save();
    s.beginPath();
    s.rect(x, y, rw, rh);
    s.clip();
    s.clearRect(x, y, rw, rh);
    const area: Area = { x, y, w: rw, h: rh, cells: (room.width + 2) * (room.height + 2), zoom: view.zoom, t, cx: w / 2, cy: h / 2 };
    for (const fx of roomVfx(room, weather)) {
      s.globalCompositeOperation = 'source-over';
      DRAW[fx.kind](s, fx, area);
    }
    s.globalAlpha = 1;
    s.globalCompositeOperation = 'destination-in';
    s.drawImage(edgeMask(room, cells), x, y, rw, rh);
    s.restore();
    const sx = Math.max(0, Math.floor(x)), sy = Math.max(0, Math.floor(y));
    const sw = Math.min(w, Math.ceil(x + rw)) - sx, sh = Math.min(h, Math.ceil(y + rh)) - sy;
    if (sw > 0 && sh > 0) ctx.drawImage(s.canvas, sx, sy, sw, sh, sx, sy, sw, sh);
  }
  ctx.restore();
}

let scratch: CanvasRenderingContext2D | null = null;
function scratchFor(w: number, h: number): CanvasRenderingContext2D {
  scratch ??= document.createElement('canvas').getContext('2d')!; // a fresh detached canvas always has a 2d context
  if (scratch.canvas.width !== w) scratch.canvas.width = w;
  if (scratch.canvas.height !== h) scratch.canvas.height = h;
  return scratch;
}

const MASK_RES = 8; // mask pixels per cell
const masks = new WeakMap<DungeonRoom, HTMLCanvasElement>();
/**
 * Alpha mask over the room + its one-cell band: solid inside the room, and in the band solid-to-clear outward on
 * floor cells (doorways, open seams into the next space) but clear on wall cells — so weather stops hard at a wall
 * and thins out through an opening. Built once per room object (a dungeon re-broadcast makes new ones).
 */
function edgeMask(room: DungeonRoom, cells: number[][]): HTMLCanvasElement {
  const cached = masks.get(room);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = (room.width + 2) * MASK_RES;
  c.height = (room.height + 2) * MASK_RES;
  const g = c.getContext('2d')!; // a fresh detached canvas always has a 2d context
  const img = g.createImageData(c.width, c.height);
  // Outward distance through the band, 0 at the room's edge to 1 at the band's outer edge; 0 inside the room.
  const out = (cell: number, frac: number, size: number) => cell < 0 ? 1 - frac : cell >= size ? frac : 0;
  for (let py = 0; py < c.height; py++) {
    const cy = Math.floor(py / MASK_RES) - 1, fy = (py % MASK_RES + 0.5) / MASK_RES;
    for (let px = 0; px < c.width; px++) {
      const cx = Math.floor(px / MASK_RES) - 1, fx = (px % MASK_RES + 0.5) / MASK_RES;
      // Floor only, inside too — a shaped room's notch is wall within its bounds.
      const within = cx >= 0 && cy >= 0 && cx < room.width && cy < room.height;
      const open = cells[room.y + cy]?.[room.x + cx] === 1 && (!within || inRoom(room, room.x + cx, room.y + cy));
      const a = open ? (1 - out(cx, fx, room.width)) * (1 - out(cy, fy, room.height)) : 0;
      const i = (py * c.width + px) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  masks.set(room, c);
  return c;
}

// ponytail: fixed caps per room — a huge open courtyard thins out rather than costing more; raise if it reads sparse.
const RAIN_MAX = 400;
const SNOW_MAX = 500;
const EMBER_MAX = 200;
const MOTE_MAX = 120;
const FOG_MAX = 40;

// ponytail: one fixed virtual camera CAM_H cells above the screen centre, particles living in the bottom TOP cells of
// air — tune these two for more or less depth.
const CAM_H = 14;
const TOP = 4;
/** How much a point at height z (cells) spreads out from the screen centre toward the camera — 1 on the floor. */
const depth = (z: number) => CAM_H / (CAM_H - z);
const rad = (deg: number) => (deg * Math.PI) / 180;

/** One room's draw area in screen px (room + fade band), and the camera it's seen through. */
interface Area { x: number; y: number; w: number; h: number; cells: number; zoom: number; t: number; cx: number; cy: number }

/** A falling/rising particle's cycle: how far through it is (0-1) and a fresh floor spot (gx, gy) every cycle. */
function cycle(a: Area, i: number, period: number) {
  const c = a.t / period + rand(i, 2);
  const n = Math.floor(c);
  return { f: c - n, n, gx: a.x + rand(i + n * 997, 0) * a.w, gy: a.y + rand(i + n * 997, 1) * a.h };
}

/** Rain from the camera's eye: each drop is a streak along its line of sight, shrinking toward the floor, then a splash. */
function drawRain(s: CanvasRenderingContext2D, fx: EnvironmentVfx, a: Area) {
  // Zoomed out, the same drops crowd fewer pixels — thin them (the low indices stay, so nothing reshuffles on a zoom).
  const count = Math.min(RAIN_MAX, Math.round(a.cells * fx.intensity * 3 * Math.min(1, a.zoom)));
  if (!count) return;
  const cell = CELL * a.zoom;
  const wx = Math.cos(rad(fx.direction)), wy = Math.sin(rad(fx.direction));
  const period = 0.45 - fx.speed * 0.3; // seconds from the top of the air to the floor — rain is a blink, not a drift
  const tail = 0.3 + fx.speed * 0.5; // streak length, in cells of height
  const slant = 0.15 * cell; // how far the wind carries a drop per cell it falls
  s.strokeStyle = fx.color;
  s.lineCap = 'round';
  s.globalAlpha = fx.opacity * 0.8;
  s.lineWidth = Math.max(1, (0.8 + (fx.scale ?? 0.5)) * a.zoom);
  s.beginPath();
  for (let i = 0; i < count; i++) {
    const { f, gx, gy } = cycle(a, i, period);
    const z = TOP * (1 - f), zt = z + tail;
    const k = depth(z), kt = depth(zt);
    s.moveTo(a.cx + (gx - wx * slant * z - a.cx) * k, a.cy + (gy - wy * slant * z - a.cy) * k);
    s.lineTo(a.cx + (gx - wx * slant * zt - a.cx) * kt, a.cy + (gy - wy * slant * zt - a.cy) * kt);
  }
  s.stroke();
  // Splashes — a ring every third drop's worth, on its own ~0.35 s clock (a fall is shorter than a ring lasts), binned
  // by age so it's a few strokes, not one per ring.
  const BINS = 4, SPLASH = 0.35, SPLASH_EDGE = 0.3;
  // Rings are a few px when zoomed out — just noise. Fade them out from zoom 1 to 0.75, skip them below.
  const splashFade = Math.min(1, (a.zoom - 0.75) / 0.25);
  if (splashFade <= 0) return;
  s.lineWidth = Math.max(0.75, 0.8 * a.zoom);
  for (let b = 0; b < BINS; b++) {
    s.globalAlpha = fx.opacity * 0.6 * (1 - b / BINS) * splashFade;
    s.beginPath();
    for (let i = 0; i < count; i += 3) {
      const { f: age, n, gx: lx, gy: ly } = cycle(a, i + 50_000, SPLASH);
      if (Math.floor(age * BINS) !== b) continue;
      // Vignette: every ring at the screen centre, thinning to SPLASH_EDGE of them in the corners.
      const d2 = ((lx - a.cx) ** 2 + (ly - a.cy) ** 2) / (a.cx ** 2 + a.cy ** 2);
      if (rand(i + n * 997, 6) > 1 - (1 - SPLASH_EDGE) * d2) continue;
      const r = (1 + age * 5) * a.zoom;
      s.moveTo(lx + r, ly);
      s.arc(lx, ly, r, 0, Math.PI * 2);
    }
    s.stroke();
  }
}

/** Flakes swaying down out of the air, big near the camera and shrinking as they settle, melting on the floor. */
function drawSnow(s: CanvasRenderingContext2D, fx: EnvironmentVfx, a: Area) {
  const count = Math.min(SNOW_MAX, Math.round(a.cells * fx.intensity * 4));
  if (!count) return;
  const cell = CELL * a.zoom;
  const wx = Math.cos(rad(fx.direction)), wy = Math.sin(rad(fx.direction));
  const period = 7 - fx.speed * 5;
  const BINS = 3;
  const paths = Array.from({ length: BINS }, () => new Path2D());
  for (let i = 0; i < count; i++) {
    const { f, gx, gy } = cycle(a, i, period);
    const z = TOP * (1 - f), k = depth(z);
    const sway = Math.sin(a.t * 1.3 + i) * 0.3 * cell; // across the wind
    const px = gx - wx * cell * z - wy * sway, py = gy - wy * cell * z + wx * sway;
    const sx = a.cx + (px - a.cx) * k, sy = a.cy + (py - a.cy) * k;
    const r = (0.8 + (fx.scale ?? 0.5) * 2.4) * a.zoom * k * (0.6 + rand(i, 3) * 0.8);
    const fade = Math.min(1, f / 0.1, (1 - f) / 0.08); // in at the top, melting at the floor
    const path = paths[Math.min(BINS - 1, Math.floor(fade * BINS))]!; // index is clamped to the array
    path.moveTo(sx + r, sy);
    path.arc(sx, sy, r, 0, Math.PI * 2);
  }
  s.fillStyle = fx.color;
  paths.forEach((path, b) => { s.globalAlpha = fx.opacity * (b + 1) / BINS; s.fill(path); });
}

/** A glow's white-hot centre, added over its tint ('lighter'). */
const HOT_CORE = '#fff4d6';

/** Sparks lifting off the floor toward the camera, flickering, carried downwind, burning out as they rise. */
function drawEmbers(s: CanvasRenderingContext2D, fx: EnvironmentVfx, a: Area) {
  const count = Math.min(EMBER_MAX, Math.round(a.cells * fx.intensity * 1.2));
  if (!count) return;
  const cell = CELL * a.zoom;
  const wx = Math.cos(rad(fx.direction)), wy = Math.sin(rad(fx.direction));
  const period = 5 - fx.speed * 3.5;
  const glow = puff(fx.color);
  s.globalCompositeOperation = 'lighter';
  for (let i = 0; i < count; i++) {
    const { f, gx, gy } = cycle(a, i, period);
    const z = TOP * f, k = depth(z);
    const wobble = Math.sin(a.t * 3 + i) * 0.2 * cell;
    const px = gx + wx * 0.8 * cell * z + wobble, py = gy + wy * 0.8 * cell * z;
    const sx = a.cx + (px - a.cx) * k, sy = a.cy + (py - a.cy) * k;
    const r = (1.5 + (fx.scale ?? 0.5) * 3) * a.zoom * k;
    s.globalAlpha = fx.opacity * (1 - f) * (0.6 + 0.4 * Math.sin(a.t * 12 + i * 3));
    s.drawImage(glow, sx - r * 2, sy - r * 2, r * 4, r * 4);
    s.fillStyle = HOT_CORE;
    s.fillRect(sx - r / 4, sy - r / 4, r / 2, r / 2);
  }
}

/** Glowing specks hanging at different heights and wandering slowly — fireflies, spores, drifting magic. */
function drawMotes(s: CanvasRenderingContext2D, fx: EnvironmentVfx, a: Area) {
  const count = Math.min(MOTE_MAX, Math.round(a.cells * fx.intensity * 0.8));
  if (!count) return;
  const cell = CELL * a.zoom;
  const wx = Math.cos(rad(fx.direction)), wy = Math.sin(rad(fx.direction));
  const drift = fx.speed * 0.3 * cell * a.t;
  const glow = puff(fx.color);
  s.globalCompositeOperation = 'lighter';
  for (let i = 0; i < count; i++) {
    const z = 0.4 + rand(i, 2) * 2.5 + Math.sin(a.t * 0.4 + i) * 0.3, k = depth(z);
    const wander = a.t * (0.2 + fx.speed) * (0.5 + rand(i, 3));
    const px = a.x + wrap(rand(i, 0) * a.w + wx * drift, a.w) + Math.sin(wander + i) * 0.6 * cell;
    const py = a.y + wrap(rand(i, 1) * a.h + wy * drift, a.h) + Math.cos(wander * 1.3 + i) * 0.6 * cell;
    const sx = a.cx + (px - a.cx) * k, sy = a.cy + (py - a.cy) * k;
    const r = (2 + (fx.scale ?? 0.5) * 4) * a.zoom * k;
    s.globalAlpha = fx.opacity * (0.5 + 0.5 * Math.sin(a.t * (1 + rand(i, 4) * 2) + i * 2.1));
    s.drawImage(glow, sx - r * 2, sy - r * 2, r * 4, r * 4);
    s.fillStyle = HOT_CORE;
    s.fillRect(sx - r / 6, sy - r / 6, r / 3, r / 3);
  }
}

/** One soft colour-to-clear puff per colour, drawn once and stamped (scaled) for every bank, ember and mote. */
const puffs = new Map<string, HTMLCanvasElement>();
function puff(color: string): HTMLCanvasElement {
  let c = puffs.get(color);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!; // a fresh detached canvas always has a 2d context
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, color);
  grad.addColorStop(0.5, `${color}99`);
  grad.addColorStop(1, `${color}00`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  puffs.set(color, c);
  return c;
}

/** Fog in three layers at different heights — each spreads by its own depth, so they slide past each other on a pan. */
const FOG_LAYERS = [0.2, 1.2, 2.4];
function drawFog(s: CanvasRenderingContext2D, fx: EnvironmentVfx, a: Area) {
  const size = CELL * (1.5 + (fx.scale ?? 0.5) * 4) * a.zoom;
  // Enough banks to overlap across the whole room (area ÷ one bank's area), more of them the thicker it is.
  const count = Math.min(FOG_MAX, Math.ceil(((a.w + size) * (a.h + size)) / (size * size) * (1 + fx.intensity * 3)));
  const dir = rad(fx.direction);
  const pxPerSec = (4 + fx.speed * 40) * a.zoom;
  const img = puff(fx.color);
  // A thin even haze on the floor under the banks, so the gaps between them never read as clear air.
  s.globalAlpha = fx.opacity * fx.intensity * 0.35;
  s.fillStyle = fx.color;
  s.fillRect(a.x, a.y, a.w, a.h);
  FOG_LAYERS.forEach((z, layer) => {
    const k = depth(z);
    for (let j = 0; j < Math.ceil(count / FOG_LAYERS.length); j++) {
      const i = j + layer * 101;
      const travel = pxPerSec * (1 + layer * 0.6) * (0.6 + rand(i, 2) * 0.8) * a.t;
      const sz = size * (0.7 + rand(i, 3) * 0.6);
      // Wrap over room + one bank, so it drifts fully out one side before it enters the other.
      const px = a.x + wrap(rand(i, 0) * (a.w + sz) + Math.cos(dir) * travel, a.w + sz) - sz / 2;
      const py = a.y + wrap(rand(i, 1) * (a.h + sz) + Math.sin(dir) * travel, a.h + sz) - sz / 2;
      const sx = a.cx + (px - a.cx) * k, sy = a.cy + (py - a.cy) * k;
      s.globalAlpha = fx.opacity * (1 - layer * 0.2) * (0.75 + 0.25 * Math.sin(a.t * 0.5 + i * 1.7)); // slow breathing
      s.drawImage(img, sx - (sz * k) / 2, sy - (sz * k) / 2, sz * k, sz * k);
    }
  });
}

const DRAW: Record<EnvironmentVfx['kind'], (s: CanvasRenderingContext2D, fx: EnvironmentVfx, a: Area) => void> = {
  rain: drawRain, snow: drawSnow, fog: drawFog, embers: drawEmbers, motes: drawMotes,
};
