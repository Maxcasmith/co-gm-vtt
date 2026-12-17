import { useEffect, useMemo, useRef, useState } from 'react';
import { LAND_TERRAINS, playerWorldMap, townCellOf, townGrid, townPointOf, type GmWorldListing, type LandTerrain, type PlayerTownMap, type TownMap, type TownOp, type TownPoint, type WorldMapState } from 'shared';
import { toScreen, toWorld, useMapCamera } from '../worldMap/useMapCamera.ts';
import { createHexInfo } from '../worldMap/drawWorldMap.ts';
import { MAX_ZOOM, MIN_ZOOM, drawTownMap, fitZoom, type TownDrawn } from '../townMap/drawTownMap.ts';
import { API } from './gmFetch.ts';
import { npcDrop } from './npcDrag.ts';
import { ROTATE_HANDLE_OFFSET } from './arenaGeometry.ts';
import { HANDLE_SCALE, buildingAt, dragTo, endDrag, startDrag, tapTown, type TownDrag, type TownHand } from './townPress.ts';

interface Props {
  town: TownMap;
  /** The whole world map: every place's name, and the land under the town. */
  map: WorldMapState | null;
  hand: TownHand;
  setHand: (patch: Partial<TownHand>) => void;
  onOps: (ops: TownOp[]) => void;
  /** The game's people: the names and faces of those standing here. */
  people: GmWorldListing[];
  /** A person put in a building (its People here). */
  onResident: (at: number, npc: string) => void;
}

/** How near a handle counts, in screen pixels. */
const HANDLE_PX = 9;
/** A drawn line's point marker, in screen pixels: inside HANDLE_PX, so the whole ring is a click on it. */
const POINT_PX = 6;
const TOKEN = '#6b6358';
const INK = '#2a6fdb';
/** How far a press on a person goes, in screen pixels, before it drags them: less is a click. */
const DRAG_PX = 4;
const r2 = (n: number) => Math.round(n * 100) / 100 + 0;

/** The GM's town map (docs/CO-GM.md, chunk 4b): the players' drawing of it with every place named, and the tool in the
 * GM's hand — drag a building to move it (its corners resize, the dot above turns it), drag out a new one, click to
 * lay lines, gates and points of interest, or to erase. Right-drag pans; the wheel zooms. A person dropped here from the
 * Folders window, or their token dragged, stands in the street there — or, on a building, is found in it. */
export default function GmTownCanvas({ town, map, hand, setHand, onOps, people, onResident }: Props) {
  const [drag, setDrag] = useState<TownDrag | null>(null);
  const dragRef = useRef<TownDrag | null>(null);
  const [pointer, setPointer] = useState<TownPoint | null>(null);

  // The GM sees every place's name, lit or not, on the land the town stands on.
  const shown: PlayerTownMap = useMemo(() => {
    const { seed: _seed, hubs: _hubs, npcs: _npcs, ...rest } = town;
    const hex = map?.locations[town.slug]?.hex;
    const facts = map && hex ? createHexInfo(playerWorldMap(map))(hex) : null;
    const terrain = facts && (LAND_TERRAINS as readonly string[]).includes(facts.terrain) ? facts.terrain as LandTerrain : 'plains';
    return { ...rest, names: Object.fromEntries(Object.entries(map?.locations ?? {}).map(([s, l]) => [s, l.name])), terrain, ...(facts?.snowy ? { snowy: true } : {}) };
  }, [town, map]);
  const grid = useMemo(() => townGrid(town), [town]);

  // The people standing here: their faces, the token under the pointer, the one being dragged, and where each was drawn.
  const faces = useRef<Record<string, HTMLImageElement>>({});
  const [faceCount, setFaceCount] = useState(0);
  const [overNpc, setOverNpc] = useState<string | null>(null);
  const [npcDrag, setNpcDrag] = useState<{ slug: string; from: { x: number; y: number }; to: TownPoint | null } | null>(null);
  const drawnRef = useRef<TownDrawn['figures']>([]);
  const stood = useMemo(() => (town.npcs ?? []).map(n => {
    const person = people.find(p => p.slug === n.slug);
    return { ...n, name: person?.name ?? n.slug, portrait: person?.portrait };
  }), [town.npcs, people]);
  useEffect(() => {
    for (const { portrait } of stood) {
      if (!portrait || faces.current[portrait]) continue;
      const img = new Image();
      img.onload = () => { faces.current[portrait] = img; setFaceCount(n => n + 1); };
      img.src = `${API}${portrait}`;
    }
  }, [stood]);
  const npcUnder = (e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
    return stood[drawnRef.current.findIndex(f => Math.hypot(e.clientX - rect.left - f.x, e.clientY - rect.top - f.y) <= f.r)]?.slug ?? null;
  };
  /** Puts a person down at `p`: in the building there, else in the street. A mark that's nobody's place is no building. */
  const stand = (npc: string, p: TownPoint) => {
    const b = buildingAt(town, p), building = town.buildings[b];
    if (building && (building.place || !building.poi)) {
      onResident(b, npc);
      setHand({ tool: 'select', selected: b, npc: null });
      return;
    }
    const was = town.npcs?.find(n => n.slug === npc), to = townCellOf(grid, p), from = was && townCellOf(grid, was);
    if (from?.gx !== to.gx || from.gy !== to.gy) onOps([{ op: 'npc', npc, x: r2(p.x), y: r2(p.y) }]);
    setHand({ tool: 'select', selected: null, npc });
  };

  const at = (e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const { w, h } = size();
    return toWorld(camRef.current, w, h, e.clientX - rect.left, e.clientY - rect.top);
  };
  const tol = () => HANDLE_PX / camRef.current.zoom;
  const { canvasRef, camRef, tick, size, moveTo, handlers } = useMapCamera({
    minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM,
    // Only a line being drawn follows the pointer.
    onHover: e => { if (hand.draft.length) setPointer(at(e)); setOverNpc(npcUnder(e)); },
  });
  // Left button is the tool (pencil cursor); right-drag pans (grabbing hand). A left press that isn't a building drag
  // is a click where it went down.
  const tapAt = useRef<TownPoint | null>(null);
  const [panning, setPanning] = useState(false);
  const tap = (p: TownPoint) => {
    const { ops, patch } = tapTown(town, hand, p, tol());
    if (Object.keys(patch).length) setHand(patch);
    if (ops.length) onOps(ops);
  };

  // A new town frames itself.
  useEffect(() => {
    const { w, h } = size();
    moveTo({ x: 0, y: 0, zoom: Math.max(fitZoom(shown, w || 800, h || 600), 1.2) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [town.slug]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 2) { setPanning(true); handlers.onPointerDown(e); return; }
    if (e.button !== 0) return;
    canvasRef.current?.setPointerCapture(e.pointerId);
    const npc = npcUnder(e);
    if (npc && hand.tool === 'erase') { onOps([{ op: 'unnpc', npc }]); return; }
    if (npc && hand.tool === 'select') { setHand({ selected: null, npc }); setNpcDrag({ slug: npc, from: { x: e.clientX, y: e.clientY }, to: null }); return; }
    if (hand.npc && hand.tool === 'select') setHand({ npc: null });
    const d = startDrag(town, hand, at(e), tol());
    if (!d) { tapAt.current = at(e); return; }
    if (d.at !== null) setHand({ selected: d.at });
    dragRef.current = d; setDrag(d);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (npcDrag) {
      if (npcDrag.to || Math.hypot(e.clientX - npcDrag.from.x, e.clientY - npcDrag.from.y) > DRAG_PX) setNpcDrag({ ...npcDrag, to: at(e) });
      return;
    }
    if (!dragRef.current) { handlers.onPointerMove(e); return; }
    dragRef.current = dragTo(town, dragRef.current, at(e)); setDrag(dragRef.current);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (npcDrag) { setNpcDrag(null); if (npcDrag.to) stand(npcDrag.slug, at(e)); return; }
    const d = dragRef.current;
    if (d) {
      dragRef.current = null; setDrag(null);
      const ops = endDrag(d);
      if (ops.length) onOps(ops);
      return;
    }
    if (tapAt.current) { const p = tapAt.current; tapAt.current = null; tap(p); return; }
    setPanning(false);
    handlers.onPointerUp(e);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (canvas.width !== Math.round(width * dpr)) { canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr); }
    const cam = camRef.current;
    const tokens = Object.entries(town.positions ?? {}).map(([name, cell]) => ({ name, at: townPointOf(grid, cell), colour: TOKEN }));
    const figures = stood.map(n => ({ name: n.name, at: (npcDrag?.slug === n.slug && npcDrag.to) || n, img: n.portrait ? faces.current[n.portrait] : undefined, faded: !!n.hidden }));
    const lit = overNpc ?? hand.npc;
    drawnRef.current = drawTownMap({ ctx, width, height, dpr, cam, town: shown, hub: null, grid, goldRoofs: hand.selected !== null ? [hand.selected] : [], tokens,
      figures, litFigure: stood.findIndex(n => n.slug === lit) }).figures;

    // The editor's marks over the drawing, in screen space.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const scr = (p: TownPoint) => toScreen(cam, width, height, p);
    ctx.strokeStyle = INK; ctx.fillStyle = INK; ctx.lineWidth = 2;
    const picked = drawnRef.current[stood.findIndex(n => n.slug === hand.npc)];
    if (picked) { ctx.beginPath(); ctx.arc(picked.x, picked.y, picked.r + 2, 0, Math.PI * 2); ctx.stroke(); }
    // A point of interest nobody's place is yet: the players see nothing there, the GM a dot.
    for (const b of town.buildings) if (b.poi && !b.place) { const s = scr(b); ctx.beginPath(); ctx.arc(s.x, s.y, 5, 0, Math.PI * 2); ctx.stroke(); }
    const box = drag?.box ?? (hand.selected !== null ? town.buildings[hand.selected] : undefined);
    if (box) {
      const c = scr(box), cos = Math.cos(box.a), sin = Math.sin(box.a);
      const off = (dx: number, dy: number) => ({ x: c.x + (dx * cos - dy * sin) * cam.zoom, y: c.y + (dx * sin + dy * cos) * cam.zoom });
      const corners = [off(-box.w / 2, -box.h / 2), off(box.w / 2, -box.h / 2), off(box.w / 2, box.h / 2), off(-box.w / 2, box.h / 2)];
      ctx.beginPath(); corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath(); ctx.stroke();
      if (!drag || drag.at !== null) {
        for (const p of corners) ctx.fillRect(p.x - 4, p.y - 4, 8, 8);
        const knob = off(0, -box.h / 2 - ROTATE_HANDLE_OFFSET * HANDLE_SCALE);
        ctx.beginPath(); ctx.arc(knob.x, knob.y, 5, 0, Math.PI * 2); ctx.fill();
      }
    }
    // The line being drawn, on to the pointer.
    if (hand.draft.length) {
      ctx.setLineDash([6, 4]); ctx.beginPath();
      [...hand.draft, ...(pointer ? [pointer] : [])].map(scr).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke(); ctx.setLineDash([]);
      // Each point laid, a ring a click finishes the line on.
      ctx.fillStyle = '#fff';
      for (const s of hand.draft.map(scr)) { ctx.beginPath(); ctx.arc(s.x, s.y, POINT_PX, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, grid, hand, drag, pointer, tick, stood, faceCount, overNpc, npcDrag]);

  return (
    <div className="gm-map gm-town-canvas" {...npcDrop((slug, e) => stand(slug, at(e)))}>
      <canvas ref={canvasRef} className={`world-map-canvas${panning ? ' world-map-canvas--panning' : hand.tool === 'select' ? ' world-map-canvas--select' : ''}`} tabIndex={0} aria-label="Town map"
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onKeyDown={handlers.onKeyDown}
        onContextMenu={e => e.preventDefault()} />
    </div>
  );
}
