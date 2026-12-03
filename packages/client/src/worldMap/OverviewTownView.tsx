import { useEffect, useMemo, useRef, useState } from 'react';
import { townBuildingAt, townGrid, type PlayerTownMap } from 'shared';
import { MAX_ZOOM, drawTownMap, fitZoom, placeCentre, type TownDrawn } from '../townMap/drawTownMap.ts';
import { toWorld, type Camera } from './useMapCamera.ts';

interface Props {
  town: PlayerTownMap;
  /** The area open in the overlay — the camera glides in to it and its roof is lit. Null frames the whole town. */
  focus: string | null;
  /** An area whose card is pointed at — its roof is lit too. */
  lit: string | null;
  /** A lit place's name or marker clicked on the map. */
  onPick: (slug: string) => void;
}

const GLIDE_MS = 450;
/** How much closer than the whole town an open area is framed. */
const AREA_ZOOM = 4;

/** A settlement's town map inside the World overlay: no grid, and no pan or zoom of the player's own — the camera frames the
 * whole town, or glides in to the open area. Click a place to open it. */
export default function OverviewTownView({ town, focus, lit, onPick }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawnRef = useRef<TownDrawn | null>(null);
  const grid = useMemo(() => townGrid(town), [town]);
  const [width, setWidth] = useState(0);
  const [over, setOver] = useState<string | null>(null);
  const camRef = useRef<Camera | null>(null);
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // A different town (declared first: runs before the glide) starts framed, not gliding over from the last one.
  useEffect(() => { camRef.current = null; }, [town]);

  // Glide to the open area (or back out to the whole town) whenever it changes; a new town or size jumps there.
  useEffect(() => {
    const height = canvasRef.current?.clientHeight ?? 0;
    if (!width || !height) return;
    const fit = fitZoom(town, width, height);
    const at = placeCentre(town, focus);
    const to: Camera = at ? { x: at.x, y: at.y, zoom: Math.min(MAX_ZOOM, fit * AREA_ZOOM) } : { x: 0, y: 0, zoom: fit };
    const from = camRef.current;
    if (!from) { camRef.current = to; setFrame(f => f + 1); return; }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / GLIDE_MS), e = t * (2 - t);
      camRef.current = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, zoom: from.zoom * (to.zoom / from.zoom) ** e };
      setFrame(f => f + 1);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [town, focus, width]);

  useEffect(() => {
    const canvas = canvasRef.current, ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !width || !camRef.current) return;
    const dpr = window.devicePixelRatio || 1;
    const height = canvas.clientHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const roofs = [focus, lit, over].map(slug => town.buildings.findIndex(b => slug && b.place === slug)).filter(b => b >= 0);
    drawnRef.current = drawTownMap({ ctx, width, height, dpr, cam: camRef.current, town, hub: null, grid, showGrid: false, goldRoofs: roofs, tokens: [] });
  }, [town, grid, width, frame, focus, lit, over]);

  /** The lit place under the pointer: its name or marker, else its house. A house the party doesn't know has no `place`. */
  function placeAt(e: React.MouseEvent<HTMLCanvasElement>): string | null {
    const rect = e.currentTarget.getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top;
    const d = drawnRef.current, cam = camRef.current;
    const hit = d && [...d.labels, ...d.marks].find(l => x >= l.x0 && x <= l.x1 && y >= l.y0 && y <= l.y1);
    const building = hit ? hit.building : cam ? townBuildingAt(town.buildings, toWorld(cam, rect.width, rect.height, x, y)) : -1;
    return town.buildings[building]?.place || null;
  }

  return (
    <canvas ref={canvasRef} className={`world-overview-town${over ? ' world-overview-canvas--over' : ''}`} role="img"
      aria-label={`Map of ${town.name}. Click a place to open it.`}
      onClick={e => { const slug = placeAt(e); if (slug) onPick(slug); }}
      onMouseMove={e => setOver(placeAt(e))} onMouseLeave={() => setOver(null)} />
  );
}
