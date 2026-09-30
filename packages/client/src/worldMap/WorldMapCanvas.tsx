import { useEffect, useMemo, useRef, useState } from 'react';
import type { GroupColor, Hex, PlayerWorldMap, RoutePreview } from 'shared';
import { GROUP_COLORS, hexDistance, hexKey, hexToPixel } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { HEX, MAX_ZOOM, MIN_ZOOM, drawWorldMap, hexAtScreen, pinsByHex, planRoute, type Camera, type HexInfo } from './drawWorldMap.ts';

interface Props {
  map: PlayerWorldMap;
  /** Terrain/region lookup for `map` (createHexInfo) — shared with route planning from the place panel. */
  info: HexInfo;
  player: string;
  myTrack: GroupColor | undefined;
  /** Routes proposed in my group (mine included), as echoed back by the server. */
  previews: RoutePreview[];
  selected: string | null;
  canTravel: boolean;
  onSelect: (slug: string | null) => void;
  onPreview: (hexes: Hex[]) => void;
  onTravel: (hexes: Hex[]) => void;
}

const DRAG_PX = 4;

/** The world hex map — the canvas outside combat and dungeons. Click a place to open it, click
 * anywhere else to plan a route there; drag to pan, wheel to zoom. */
export default function WorldMapCanvas({ map, info, player, myTrack, previews, selected, canTravel, onSelect, onPreview, onTravel }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const probeRefs = useRef<Partial<Record<GroupColor, HTMLSpanElement | null>>>({});
  const camRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const dragRef = useRef<{ sx: number; sy: number; cx: number; cy: number; moved: boolean } | null>(null);
  const frameRef = useRef(0);
  const [hover, setHover] = useState<Hex | null>(null);
  const [camTick, setCamTick] = useState(0);

  const pins = useMemo(() => pinsByHex(map), [map]);
  const myHex = myTrack ? map.groupHexes[myTrack] : undefined;
  const myPreview = previews.find(p => p.track === myTrack && p.player === player && p.hexes.length);

  // Centre on my group when the map first loads and whenever it moves.
  const myHexKey = myHex ? hexKey(myHex) : '';
  useEffect(() => {
    if (!myHex) return;
    const p = hexToPixel(myHex, HEX);
    camRef.current = { ...camRef.current, x: p.x, y: p.y };
    setCamTick(t => t + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myHexKey]);

  // Draw on the next frame whenever anything drawn changes — never in a loop.
  useEffect(() => {
    cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;
      const dpr = window.devicePixelRatio || 1;
      const width = canvas.clientWidth, height = canvas.clientHeight;
      if (canvas.width !== Math.round(width * dpr)) { canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const trackColours: Partial<Record<GroupColor, string>> = {};
      for (const c of GROUP_COLORS) {
        const el = probeRefs.current[c];
        if (el) trackColours[c] = getComputedStyle(el).getPropertyValue('--track').trim();
      }
      drawWorldMap({ ctx, width, height, cam: camRef.current, map, info, pins, trackColours, myTrack, previews, selected, hover });
    });
    return () => cancelAnimationFrame(frameRef.current);
  }, [map, info, pins, myTrack, previews, selected, hover, camTick]);

  useEffect(() => {
    const redraw = () => setCamTick(t => t + 1);
    window.addEventListener('resize', redraw);
    return () => window.removeEventListener('resize', redraw);
  }, []);

  const size = () => ({ w: canvasRef.current?.clientWidth ?? 0, h: canvasRef.current?.clientHeight ?? 0 });
  const hexAt = (e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const { w, h } = size();
    return hexAtScreen(camRef.current, w, h, e.clientX - rect.left, e.clientY - rect.top);
  };
  const zoomBy = (factor: number, sx?: number, sy?: number) => {
    const cam = camRef.current;
    const { w, h } = size();
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, cam.zoom * factor));
    // Keep the point under the cursor (or the centre) fixed while zooming.
    const px = (sx ?? w / 2) - w / 2, py = (sy ?? h / 2) - h / 2;
    camRef.current = { zoom, x: cam.x + px / cam.zoom - px / zoom, y: cam.y + py / cam.zoom - py / zoom };
    setCamTick(t => t + 1);
  };
  const panBy = (dx: number, dy: number) => {
    camRef.current = { ...camRef.current, x: camRef.current.x + dx / camRef.current.zoom, y: camRef.current.y + dy / camRef.current.zoom };
    setCamTick(t => t + 1);
  };

  function onPointerDown(e: React.PointerEvent) {
    canvasRef.current?.setPointerCapture(e.pointerId);
    dragRef.current = { sx: e.clientX, sy: e.clientY, cx: camRef.current.x, cy: camRef.current.y, moved: false };
  }
  function onPointerMove(e: React.PointerEvent) {
    const drag = dragRef.current;
    if (drag) {
      if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > DRAG_PX) drag.moved = true;
      if (drag.moved) {
        const z = camRef.current.zoom;
        camRef.current = { ...camRef.current, x: drag.cx - (e.clientX - drag.sx) / z, y: drag.cy - (e.clientY - drag.sy) / z };
        setCamTick(t => t + 1);
        return;
      }
    }
    const h = hexAt(e);
    setHover(prev => (prev && prev.q === h.q && prev.r === h.r ? prev : h));
  }
  function onPointerUp(e: React.PointerEvent) {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.moved) return;
    const h = hexAt(e);
    const pin = pins.get(hexKey(h));
    if (pin) { onSelect(pin[0]); return; }
    if (!myHex) return;
    const route = planRoute(info, myHex, h);
    onPreview(route?.hexes ?? []);
  }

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

  const dest = myPreview?.hexes.at(-1);
  const destPin = dest ? pins.get(hexKey(dest)) : undefined;
  const destRegion = dest ? info(dest).region : null;
  const destName = destPin?.[1].name ?? (destRegion ? `${map.locations[destRegion]?.name ?? 'Unknown lands'} — open country` : 'Uncharted wilds');

  return (
    <div className="world-map">
      <canvas
        ref={canvasRef}
        className="world-map-canvas"
        tabIndex={0}
        role="application"
        aria-label="World map. Arrow keys pan, plus and minus zoom. Click a place for details, anywhere else to plan a route."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
        onKeyDown={onKeyDown}
        onContextMenu={e => e.preventDefault()}
      />
      {/* Track colours live in CSS (party-groups.css) — read back here for the canvas. */}
      {GROUP_COLORS.map(c => <span key={c} hidden data-color={c} ref={el => { probeRefs.current[c] = el; }} />)}

      {myPreview && dest && myHex && (
        <div className="world-map-route" role="status">
          <div className="world-map-route-text">
            <span className="world-map-route-dest">{destName}</span>
            <span className="world-map-route-meta">
              {hexDistance(myHex, dest)} league{hexDistance(myHex, dest) === 1 ? '' : 's'} · {myPreview.hours} hour{myPreview.hours === 1 ? '' : 's'}
            </span>
          </div>
          {destRegion && !destPin && (
            <Button variant="ghost" color="secondary" size="sm" onClick={() => onSelect(destRegion)}>Region</Button>
          )}
          <Button variant="outline" color="secondary" size="sm" onClick={() => onPreview([])}>Cancel</Button>
          <Button size="sm" disabled={!canTravel} title={canTravel ? undefined : 'Start the session to travel'} onClick={() => onTravel(myPreview.hexes)}>
            Travel
          </Button>
        </div>
      )}

      <div className="world-map-controls">
        <Button variant="outline" color="secondary" size="sm" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>+</Button>
        <Button variant="outline" color="secondary" size="sm" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.25)}>−</Button>
        {myHex && (
          <Button variant="outline" color="secondary" size="sm" onClick={() => {
            const p = hexToPixel(myHex, HEX);
            camRef.current = { ...camRef.current, x: p.x, y: p.y };
            setCamTick(t => t + 1);
          }}>Party</Button>
        )}
      </div>
    </div>
  );
}
