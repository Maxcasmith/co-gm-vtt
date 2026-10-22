import { useEffect, useMemo, type RefObject } from 'react';
import type { DungeonRoom, EnvironmentVfx } from 'shared';
import { CELL } from './constants.ts';

type Point = { x: number; y: number };

/**
 * Room weather (rain, fog) — its own canvas just above the map, so the map never has to redraw per frame for it.
 * Clipped to each room (fading out through its doorways — see edgeMask) and to the sight polygon (nothing shows through fog-of-war), and its rAF loop runs only while
 * a room with weather is in sight: a dry map costs nothing. Every particle's position is a pure function of time and
 * its index, so there's no per-particle state to step or allocate.
 */
export function useEnvironmentVfx(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  mapRef: RefObject<HTMLCanvasElement | null>,
  rooms: DungeonRoom[] | undefined,
  cells: number[][] | undefined,
  visiblePolygon: Point[] | null,
  panRef: { readonly current: Point },
  zoomRef: { readonly current: number },
  active: boolean,
) {
  const wet = useMemo(() => (rooms ?? []).filter(r => r.environmentVfx?.length), [rooms]);
  // Only rooms the sight polygon can reach — decided per React change (a step, a door), never per frame.
  const inSight = useMemo(() => {
    if (!visiblePolygon) return wet;
    const xs = visiblePolygon.map(p => p.x), ys = visiblePolygon.map(p => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    return wet.filter(r => r.x - 1 < x1 && r.x + r.width + 1 > x0 && r.y - 1 < y1 && r.y + r.height + 1 > y0); // +1: the fade band
  }, [wet, visiblePolygon]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const clear = () => ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!active || !cells || !inSight.length) { clear(); return; }
    let raf = requestAnimationFrame(function tick(now) {
      if (canvas.width !== canvas.offsetWidth) canvas.width = canvas.offsetWidth;
      if (canvas.height !== canvas.offsetHeight) canvas.height = canvas.offsetHeight;
      clear();
      const rect = mapRef.current?.getBoundingClientRect();
      const view = { panX: (rect?.left ?? 0) + panRef.current.x, panY: (rect?.top ?? 0) + panRef.current.y, zoom: zoomRef.current };
      drawEnvironmentVfx(ctx, inSight, cells, visiblePolygon, view, canvas.width, canvas.height, now / 1000);
      raf = requestAnimationFrame(tick);
    });
    return () => { cancelAnimationFrame(raf); clear(); };
  }, [canvasRef, mapRef, panRef, zoomRef, active, cells, inSight, visiblePolygon]);
}

/** Cheap deterministic 0-1 noise per (index, channel) — places each particle without storing it. */
const rand = (i: number, k: number) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };
/** Wrap v into [0, m). */
const wrap = (v: number, m: number) => ((v % m) + m) % m;

function drawEnvironmentVfx(
  ctx: CanvasRenderingContext2D, rooms: DungeonRoom[], cells: number[][], polygon: Point[] | null,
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
    for (const fx of room.environmentVfx ?? []) {
      if (fx.kind === 'rain') drawRain(s, fx, x, y, rw, rh, (room.width + 2) * (room.height + 2), view.zoom, t);
      else drawFog(s, fx, x, y, rw, rh, view.zoom, t);
    }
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
      const inside = cx >= 0 && cx < room.width && cy >= 0 && cy < room.height;
      const open = inside || cells[room.y + cy]?.[room.x + cx] === 1;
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
const FOG_MAX = 40;

function drawRain(ctx: CanvasRenderingContext2D, fx: EnvironmentVfx, x: number, y: number, rw: number, rh: number, cells: number, zoom: number, t: number) {
  const count = Math.min(RAIN_MAX, Math.round(cells * fx.intensity * 3));
  if (!count) return;
  const a = (fx.direction * Math.PI) / 180;
  const dx = Math.cos(a), dy = Math.sin(a);
  const pxPerSec = (200 + fx.speed * 900) * zoom;
  const len = (8 + fx.speed * 20) * zoom;
  ctx.strokeStyle = fx.color;
  ctx.lineCap = 'round';
  // Streaks — one path, one stroke.
  ctx.globalAlpha = fx.opacity * 0.8;
  ctx.lineWidth = Math.max(1, 1.2 * zoom);
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const travel = pxPerSec * (0.7 + rand(i, 2) * 0.6) * t;
    const px = x + wrap(rand(i, 0) * rw + dx * travel, rw + len) - len / 2;
    const py = y + wrap(rand(i, 1) * rh + dy * travel, rh + len) - len / 2;
    ctx.moveTo(px, py);
    ctx.lineTo(px - dx * len, py - dy * len);
  }
  ctx.stroke();
  // Splashes — expanding rings, binned by age so it's a few strokes, not one per ring.
  const splashes = Math.ceil(count / 4);
  const BINS = 4;
  ctx.lineWidth = Math.max(0.75, 0.8 * zoom);
  for (let b = 0; b < BINS; b++) {
    ctx.globalAlpha = fx.opacity * 0.6 * (1 - b / BINS);
    ctx.beginPath();
    for (let i = 0; i < splashes; i++) {
      const life = t * (1.5 + fx.speed * 2) + rand(i, 3);
      const age = life - Math.floor(life);
      if (Math.floor(age * BINS) !== b) continue;
      const cycle = Math.floor(life); // a new spot each cycle
      const sx = x + rand(i + cycle * 997, 4) * rw, sy = y + rand(i + cycle * 997, 5) * rh;
      const r = (1 + age * 5) * zoom;
      ctx.moveTo(sx + r, sy);
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** One soft white-to-clear puff per colour, drawn once and stamped (scaled) for every bank. */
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

function drawFog(ctx: CanvasRenderingContext2D, fx: EnvironmentVfx, x: number, y: number, rw: number, rh: number, zoom: number, t: number) {
  const scale = fx.scale ?? 0.5;
  const size = CELL * (1.5 + scale * 4) * zoom;
  // Enough banks to overlap across the whole room (area ÷ one bank's area), more of them the thicker it is.
  const count = Math.min(FOG_MAX, Math.ceil(((rw + size) * (rh + size)) / (size * size) * (1 + fx.intensity * 3)));
  const a = (fx.direction * Math.PI) / 180;
  const pxPerSec = (4 + fx.speed * 40) * zoom;
  const img = puff(fx.color);
  // A thin even haze under the banks, so the gaps between them never read as clear air.
  ctx.globalAlpha = fx.opacity * fx.intensity * 0.35;
  ctx.fillStyle = fx.color;
  ctx.fillRect(x, y, rw, rh);
  for (let i = 0; i < count; i++) {
    const travel = pxPerSec * (0.6 + rand(i, 2) * 0.8) * t;
    const s = size * (0.7 + rand(i, 3) * 0.6);
    // Wrap over room + one puff, so a bank drifts fully out one side before it enters the other.
    const px = x + wrap(rand(i, 0) * (rw + s) + Math.cos(a) * travel, rw + s) - s;
    const py = y + wrap(rand(i, 1) * (rh + s) + Math.sin(a) * travel, rh + s) - s;
    ctx.globalAlpha = fx.opacity * (0.75 + 0.25 * Math.sin(t * 0.5 + i * 1.7)); // slow breathing
    ctx.drawImage(img, px, py, s, s);
  }
  ctx.globalAlpha = 1;
}
