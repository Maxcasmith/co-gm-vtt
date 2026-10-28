import { useEffect, useRef } from 'react';
import type { CursorPos } from 'shared';
import { dispatch, on } from '../events.ts';

type Point = { x: number; y: number };

interface Options {
  /** My character's name — colours my own pings. */
  player: string;
  /** The map on screen (`battle:<id>`, `world`, `town:<slug>`), or null while this map isn't showing. */
  mapId: string | null;
  /** Window (client) coordinates to this map's own units, and back. */
  toMap: (clientX: number, clientY: number) => Point;
  toScreen: (p: Point) => Point;
}

interface Ping extends CursorPos { name: string; at: number }

const HOLD_MS = 1000;
const HOLD_SLOP_PX = 6;
const DROP_MS = 400;
const RIPPLES = 3, RIPPLE_GAP_MS = 150, RIPPLE_MS = 700, RIPPLE_R = 40;
const PING_MS = 5000, PING_FADE_MS = 500;

/**
 * Other players' pointers and pings on a map, drawn on their own overlay canvas (`layerRef`, give it the
 * float-overlay class) so the map itself never redraws for them. Call `move`/`leave` from the map's pointer events
 * to share your own pointer, and `press` on a mouse/pointer down: holding the left button still for 1s pings that
 * spot for everyone in your group, you included. `pingedRef` is true once the current press has pinged — check it
 * before treating the release as a click.
 */
export function useMapPresence(opts: Options) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const layerRef = useRef<HTMLCanvasElement>(null);
  const cursorsRef = useRef(new Map<string, CursorPos>());
  const pingsRef = useRef<Ping[]>([]);
  const frameRef = useRef(0);

  // Redraws every frame while there's something on this map to show (cursors follow the camera), then stops.
  function kick() {
    if (frameRef.current) return;
    const frame = () => {
      frameRef.current = 0;
      const canvas = layerRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const now = performance.now();
      pingsRef.current = pingsRef.current.filter(p => now - p.at < PING_MS);
      const { mapId, toScreen } = optsRef.current;
      if (!mapId) return;
      let live = false;
      for (const [name, c] of cursorsRef.current) {
        if (c.mapId !== mapId) continue;
        drawCursor(ctx, name, toScreen(c));
        live = true;
      }
      for (const p of pingsRef.current) {
        if (p.mapId !== mapId) continue;
        drawPing(ctx, p.name, toScreen(p), now - p.at);
        live = true;
      }
      if (live) frameRef.current = requestAnimationFrame(frame);
    };
    frameRef.current = requestAnimationFrame(frame);
  }
  // A map coming back on screen (or switching map) picks up whatever is already there.
  useEffect(kick, [opts.mapId]);

  // One that stops moving for 10s is dropped, which also clears the cursor of a player who disconnected.
  useEffect(() => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const drop = (name: string) => { clearTimeout(timers.get(name)); timers.delete(name); cursorsRef.current.delete(name); };
    const offCursor = on('vtt:cursor:received', ({ name, cursor }) => {
      if (!cursor) { drop(name); return; }
      cursorsRef.current.set(name, cursor);
      clearTimeout(timers.get(name));
      timers.set(name, setTimeout(() => drop(name), 10_000));
      kick();
    });
    const offPing = on('vtt:ping:received', ({ name, ping }) => {
      pingsRef.current.push({ ...ping, name, at: performance.now() });
      kick();
    });
    return () => { offCursor(); offPing(); timers.forEach(clearTimeout); cancelAnimationFrame(frameRef.current); frameRef.current = 0; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ponytail: leading-edge throttle — the last move inside a 50ms window isn't sent; add a trailing send if cursors visibly stop short.
  const sentAtRef = useRef(0);
  function move(clientX: number, clientY: number) {
    const { mapId, toMap } = optsRef.current;
    if (!mapId || performance.now() - sentAtRef.current < 50) return;
    sentAtRef.current = performance.now();
    dispatch('vtt:cursor:send', { cursor: { ...toMap(clientX, clientY), mapId } });
  }
  function leave() {
    if (optsRef.current.mapId) dispatch('vtt:cursor:send', { cursor: null });
  }

  const pingedRef = useRef(false);
  function press(e: { button: number; clientX: number; clientY: number }) {
    pingedRef.current = false;
    if (e.button !== 0 || !optsRef.current.mapId) return;
    const sx = e.clientX, sy = e.clientY;
    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
    };
    const onMove = (m: PointerEvent) => { if (Math.hypot(m.clientX - sx, m.clientY - sy) > HOLD_SLOP_PX) stop(); };
    const timer = setTimeout(() => {
      stop();
      const { mapId, toMap, player } = optsRef.current;
      if (!mapId) return;
      pingedRef.current = true;
      const ping = { ...toMap(sx, sy), mapId };
      dispatch('vtt:ping:send', { ping });
      pingsRef.current.push({ ...ping, name: player, at: performance.now() });
      kick();
    }, HOLD_MS);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
  }

  return { layerRef, move, leave, press, pingedRef };
}

/** A player's colour, hashed from their name so every client shows them the same. */
// ponytail: hashed hue, two names can land close together; assign colours server-side if that bites.
function colourOf(name: string): string {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return `hsl(${Math.abs(hash) % 360}, 85%, 65%)`;
}

/** A translucent dot plus the player's name. */
function drawCursor(ctx: CanvasRenderingContext2D, name: string, { x, y }: Point) {
  ctx.save();
  ctx.font = 'bold 12px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.fillStyle = colourOf(name);
  ctx.globalAlpha = 0.45;
  ctx.beginPath();
  ctx.arc(x, y, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 0.8;
  ctx.strokeText(name, x + 11, y);
  ctx.fillText(name, x + 11, y);
  ctx.restore();
}

/** A pin that fades in as it drops onto (x, y), throws out ripples when it lands, and fades at the end. `t`: ms since the ping. */
function drawPing(ctx: CanvasRenderingContext2D, name: string, { x, y }: Point, t: number) {
  const colour = colourOf(name);
  ctx.save();
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2.5;
  for (let i = 0; i < RIPPLES; i++) {
    const r = (t - DROP_MS - i * RIPPLE_GAP_MS) / RIPPLE_MS;
    if (r <= 0 || r >= 1) continue;
    ctx.globalAlpha = 0.8 * (1 - r);
    ctx.beginPath();
    ctx.ellipse(x, y, RIPPLE_R * r, RIPPLE_R * r * 0.5, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  const drop = Math.min(1, t / DROP_MS);
  const fall = 1 - drop * drop; // accelerates into the ground
  ctx.globalAlpha = drop * Math.min(1, (PING_MS - t) / PING_FADE_MS);
  ctx.translate(x, y - fall * 40);
  // Teardrop: a round head with its point on the spot.
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-4, -8, -9, -13, -9, -20);
  ctx.arc(0, -20, 9, Math.PI, 0);
  ctx.bezierCurveTo(9, -13, 4, -8, 0, 0);
  ctx.closePath();
  ctx.fillStyle = colour;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, -20, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.restore();
}
