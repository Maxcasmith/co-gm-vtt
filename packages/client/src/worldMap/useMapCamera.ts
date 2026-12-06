import { useEffect, useRef, useState } from 'react';
import { on } from '../events.ts';

/** Map camera: the world point at the canvas centre, and pixels per world unit. */
export interface Camera { x: number; y: number; zoom: number }

export const toScreen = (cam: Camera, w: number, h: number, p: { x: number; y: number }) =>
  ({ x: (p.x - cam.x) * cam.zoom + w / 2, y: (p.y - cam.y) * cam.zoom + h / 2 });
export const toWorld = (cam: Camera, w: number, h: number, sx: number, sy: number) =>
  ({ x: (sx - w / 2) / cam.zoom + cam.x, y: (sy - h / 2) / cam.zoom + cam.y });

const DRAG_PX = 4;

interface Options {
  minZoom: number;
  maxZoom: number;
  /** A click that didn't drag. */
  onTap?: (e: React.PointerEvent) => void;
  /** The pointer moving without dragging. */
  onHover?: (e: React.PointerEvent) => void;
  /** Paint mode: left button held paints (called on press and on every move), right-drag pans. onTap isn't used. */
  onPaint?: (e: React.PointerEvent, first: boolean) => void;
}

/** Pan (drag, arrow keys) and zoom (wheel, +/−, cursor-anchored) for a map canvas — shared by the
 * world and town maps. `tick` changes on every camera move and resize: redraw on it. */
export function useMapCamera({ minZoom, maxZoom, onTap, onHover, onPaint }: Options) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const camRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const dragRef = useRef<{ sx: number; sy: number; cx: number; cy: number; moved: boolean } | null>(null);
  const paintingRef = useRef(false);
  const [tick, setTick] = useState(0);
  // Read at zoom time: the wheel listener is bound once, and a caller's limits can change (a town's
  // zoom-out cap depends on its size).
  const limitsRef = useRef({ minZoom, maxZoom });
  limitsRef.current = { minZoom, maxZoom };
  const redraw = () => setTick(t => t + 1);

  const size = () => ({ w: canvasRef.current?.clientWidth ?? 0, h: canvasRef.current?.clientHeight ?? 0 });
  const moveTo = (cam: Partial<Camera>) => { camRef.current = { ...camRef.current, ...cam }; redraw(); };
  const zoomBy = (factor: number, sx?: number, sy?: number) => {
    const cam = camRef.current;
    const { w, h } = size();
    const zoom = Math.min(limitsRef.current.maxZoom, Math.max(limitsRef.current.minZoom, cam.zoom * factor));
    // Keep the point under the cursor (or the centre) fixed while zooming.
    const px = (sx ?? w / 2) - w / 2, py = (sy ?? h / 2) - h / 2;
    moveTo({ zoom, x: cam.x + px / cam.zoom - px / zoom, y: cam.y + py / cam.zoom - py / zoom });
  };
  const panBy = (dx: number, dy: number) => moveTo({ x: camRef.current.x + dx / camRef.current.zoom, y: camRef.current.y + dy / camRef.current.zoom });

  function onPointerDown(e: React.PointerEvent) {
    if (onPaint && e.button !== 0 && e.button !== 2) return;
    canvasRef.current?.setPointerCapture(e.pointerId);
    if (onPaint && e.button === 0) { paintingRef.current = true; onPaint(e, true); return; }
    dragRef.current = { sx: e.clientX, sy: e.clientY, cx: camRef.current.x, cy: camRef.current.y, moved: false };
  }
  function onPointerMove(e: React.PointerEvent) {
    if (paintingRef.current) { onPaint?.(e, false); onHover?.(e); return; }
    const drag = dragRef.current;
    if (drag) {
      if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > DRAG_PX) drag.moved = true;
      if (drag.moved) {
        const z = camRef.current.zoom;
        moveTo({ x: drag.cx - (e.clientX - drag.sx) / z, y: drag.cy - (e.clientY - drag.sy) / z });
        return;
      }
    }
    onHover?.(e);
  }
  function onPointerUp(e: React.PointerEvent) {
    paintingRef.current = false;
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag && !drag.moved && !onPaint) onTap?.(e);
  }
  // Paint mode pans on right-drag, so the browser menu must stay shut.
  const onContextMenu = (e: React.MouseEvent) => { if (onPaint) e.preventDefault(); };
  function onKeyDown(e: React.KeyboardEvent) {
    const step = 80;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => panBy(-step, 0), ArrowRight: () => panBy(step, 0),
      ArrowUp: () => panBy(0, -step), ArrowDown: () => panBy(0, step),
      '+': () => zoomBy(1.2), '=': () => zoomBy(1.2), '-': () => zoomBy(1 / 1.2),
    };
    const action = keys[e.key];
    if (action) { e.preventDefault(); action(); }
  }

  // Wheel needs a non-passive listener to stop the page scrolling.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - rect.left, e.clientY - rect.top);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    window.addEventListener('resize', redraw);
    const off = on('vtt:dev:redraw', redraw);
    return () => { window.removeEventListener('resize', redraw); off(); };
  }, []);

  return { canvasRef, camRef, tick, size, moveTo, zoomBy, handlers: { onPointerDown, onPointerMove, onPointerUp, onKeyDown, onContextMenu } };
}
