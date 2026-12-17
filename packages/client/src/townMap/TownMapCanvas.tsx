import { useEffect, useMemo, useRef, useState } from 'react';
import type { EnvironmentVfx, GenreTone, GroupColor, LocationDetail, PlayerTownMap, TownPoint, TownState } from 'shared';
import { TOWN_STEP_FT, townBuildingAt, townCellOf, townDropTarget, townGrid, townPath, townPointOf, townWalkLine } from 'shared';
import { toScreen, toWorld, useMapCamera } from '../worldMap/useMapCamera.ts';
import { useMapPresence } from '../canvas/remoteCursors.ts';
import { MAX_ZOOM, MIN_ZOOM, drawTownMap, fitZoom, placeCentre, type TownDrawn } from './drawTownMap.ts';
import { useScreenVfx } from '../canvas/environmentVfx.ts';
import { useEasedHour } from '../canvas/useEasedHour.ts';
import { on } from '../events.ts';
import { API } from '../characterSheet/helpers.tsx';
import LocationPanel from '../worldMap/LocationPanel.tsx';
import StreetInfo from './StreetInfo.tsx';
import { STREETS_Z } from './streetLabels.ts';

type Cell = { gx: number; gy: number };
/** A walk of `steps` hexes in feet — what the drag label reads, like a dungeon's. */
const townFeet = (steps: number) => steps * TOWN_STEP_FT;
/** Per cell walked, and the longest a walk is drawn for — a cross-town walk speeds up rather than crawling. */
const STEP_MS = 120, MAX_WALK_MS = 2500;
/** How long a just-found place stays lit gold. */
const FOUND_MS = 1600;
/** Tokens of other groups in the same town. */
const OTHER_GROUP = '#6b6358';

interface Props {
  /** Where the place panels render — GamePage's right HUD rail. */
  panelHost?: HTMLElement | null;
  /** My character's name — colours my own pings. */
  player: string;
  town: PlayerTownMap;
  /** The place my group is at, if it's one of the town's. */
  hub: string | null;
  myTrack: GroupColor | undefined;
  /** Names of everyone in my group — ringed in my track colour; everyone else's tokens in a neutral one. */
  party: string[];
  /** Ask the server to walk my token to a cell (it checks the route and moves everyone's view). */
  onMove: (cell: Cell) => void;
  /** False outside a session: my token can't be picked up (the server refuses the move anyway). */
  canMove: boolean;
  /** Character name → portrait URL. */
  tokenUrls: Record<string, string>;
  /** The campaign's sky (shared climate.ts skyAt), drawn over the whole map. */
  weather: EnvironmentVfx[];
  tone?: GenreTone | undefined;
  hour?: number | undefined;
  /** The place whose panel is open (GamePage's selectedPlace, shared with the world map) and its details once loaded. */
  selected: string | null;
  detail: LocationDetail | null;
  onSelect: (slug: string | null) => void;
  onAddNote: (text: string) => void;
  /** The board's icon clicked from inside its place — opens the board. */
  onReadBoard: () => void;
  /** People in the streets right now (TownState.figures). */
  figures?: TownState['figures'];
}

/** The town map — shown instead of the world map while my group is in a town. Every character stands on the town's
 * grid (shared townGrid.ts); drag your own token to walk it, or tell the Adventure Log where you're going. Right-drag the
 * map to pan, wheel or +/− to zoom. */
export default function TownMapCanvas({ player, town, hub, myTrack, party, onMove, canMove, tokenUrls, weather, tone, hour: clockHour, selected, detail, onSelect, onAddNote, onReadBoard, figures = [], panelHost }: Props) {
  const hour = useEasedHour(clockHour);
  const probeRef = useRef<HTMLSpanElement>(null);
  // `party` is a fresh array every GamePage render — key effects on its contents, not its identity.
  const partyKey = party.join('|');
  const frameRef = useRef(0);
  const weatherRef = useRef<HTMLCanvasElement>(null);
  useScreenVfx(weatherRef, weather);
  const [step, setStep] = useState(0);
  const { canvasRef, camRef, tick, size, moveTo, handlers } = useMapCamera({
    // No further out than a little past the whole town — the canvas fills the window.
    minZoom: Math.max(MIN_ZOOM, fitZoom(town, window.innerWidth, window.innerHeight) * 0.7),
    maxZoom: MAX_ZOOM,
    onHover: e => presence.move(e.clientX, e.clientY),
  });
  // Other players' pointers and pings; the camera maps between screen and town coordinates.
  const presence = useMapPresence({
    player,
    mapId: `town:${town.slug}`,
    toMap: (clientX, clientY) => {
      const rect = canvasRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
      const { w, h } = size();
      return toWorld(camRef.current, w, h, clientX - rect.left, clientY - rect.top);
    },
    toScreen: p => {
      const rect = canvasRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
      const { w, h } = size();
      const at = toScreen(camRef.current, w, h, p);
      return { x: at.x + rect.left, y: at.y + rect.top };
    },
  });

  // Rebuilt only when the town's shapes change (a building claimed, the GM redrawing it) — not on every move.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const grid = useMemo(() => townGrid(town), [town.slug, town.buildings.length, town.rev]);
  const positions = town.positions ?? {};
  const mine = positions[player];

  /** Frame the whole town, centred on my token (or the party's building, or the town centre). */
  function frame() {
    const { w, h } = size();
    const at = (mine && townPointOf(grid, mine)) ?? placeCentre(town, hub) ?? town.gates[0] ?? { x: 0, y: 0 };
    moveTo({ x: at.x, y: at.y, zoom: Math.max(fitZoom(town, w, h), 1.2) });
  }
  // A new town frames itself; moving between its places keeps the view where it is.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(frame, [town.slug]);

  // A place the party has just found (heard of, asked the way to, walked past): lit gold for a moment and the view goes
  // to it — the same for a house or a point of interest's marker.
  const [found, setFound] = useState<number[]>([]);
  const namesRef = useRef<{ slug: string; names: Record<string, string> }>({ slug: town.slug, names: town.names });
  useEffect(() => {
    const prev = namesRef.current;
    namesRef.current = { slug: town.slug, names: town.names };
    if (prev.slug !== town.slug) return;
    const fresh = town.buildings.flatMap((b, i) => (b.place && town.names[b.place] && !prev.names[b.place] ? [i] : []));
    if (!fresh.length) return;
    setFound(fresh);
    moveTo({ x: town.buildings[fresh[0]!]!.x, y: town.buildings[fresh[0]!]!.y });
    const t = setTimeout(() => setFound([]), FOUND_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [town]);

  // Portraits, keyed by character name; a redraw once each lands.
  const imgsRef = useRef<Record<string, HTMLImageElement>>({});
  const namesKey = Object.keys(positions).sort().join('|');
  useEffect(() => {
    for (const name of Object.keys(positions)) {
      const url = tokenUrls[name];
      if (!url || imgsRef.current[name]) continue;
      const img = new Image();
      img.onload = () => { imgsRef.current[name] = img; setStep(s => s + 1); };
      img.src = url;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [namesKey, tokenUrls]);
  // Street figures' faces, keyed by URL — two of them may both be "Someone".
  const faceImgs = useRef<Record<string, HTMLImageElement>>({});
  const facesKey = figures.map(f => f.portrait ?? '').join('|');
  useEffect(() => {
    for (const url of new Set(figures.flatMap(f => (f.portrait ? [f.portrait] : [])))) {
      if (faceImgs.current[url]) continue;
      const img = new Image();
      img.onload = () => { faceImgs.current[url] = img; setStep(s => s + 1); };
      img.src = `${API}${url}`; // a path on the API, which is on its own port
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facesKey]);
  /** The street figure under the pointer (its index in `figures`), -1 for none — its name shows. */
  const [overFigure, setOverFigure] = useState(-1);

  // Tokens walk their route to a new cell instead of jumping; a new town, or a cell with no route, snaps.
  const walksRef = useRef(new Map<string, { pts: TownPoint[]; start: number; dur: number }>());
  const prevRef = useRef<{ slug: string; positions: Record<string, Cell> }>({ slug: town.slug, positions });
  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = { slug: town.slug, positions };
    if (prev.slug !== town.slug) { walksRef.current.clear(); return; }
    const now = performance.now();
    for (const [name, to] of Object.entries(positions)) {
      const from = prev.positions[name];
      if (!from || (from.gx === to.gx && from.gy === to.gy)) continue;
      const path = townPath(grid, from, to);
      if (!path?.length) { walksRef.current.delete(name); continue; }
      walksRef.current.set(name, { pts: townWalkLine(grid, from, path), start: now, dur: Math.min(MAX_WALK_MS, path.length * STEP_MS) });
    }
    let raf = 0;
    const walk = (t: number) => {
      for (const [name, w] of walksRef.current) if (t - w.start >= w.dur) walksRef.current.delete(name);
      setStep(s => s + 1);
      if (walksRef.current.size) raf = requestAnimationFrame(walk);
    };
    if (walksRef.current.size) raf = requestAnimationFrame(walk);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [town]);

  /** Where a token is drawn this frame: along its walk, else its cell. */
  function drawnAt(name: string, cell: Cell, now: number): TownPoint {
    const w = walksRef.current.get(name);
    if (!w) return townPointOf(grid, cell);
    // Constant speed along the line, corner to corner.
    const lens = w.pts.slice(1).map((q, k) => Math.hypot(q.x - w.pts[k]!.x, q.y - w.pts[k]!.y));
    let left = Math.min(1, (now - w.start) / w.dur) * lens.reduce((a, b) => a + b, 0), k = 0;
    while (k < lens.length - 1 && left > lens[k]!) left -= lens[k++]!;
    const p = w.pts[k]!, q = w.pts[k + 1]!, u = lens[k] ? Math.min(1, left / lens[k]!) : 1;
    return { x: p.x + (q.x - p.x) * u, y: p.y + (q.y - p.y) * u };
  }

  // Dragging my own token: it follows the pointer, and a drop on a cell with a route there asks the server to walk it.
  const dragRef = useRef<TownPoint | null>(null);
  /** Token circles and place-name boxes on screen as last drawn. */
  const drawnRef = useRef<TownDrawn>({ tokens: {}, labels: [], streets: [], board: null, marks: [], figures: [] });
  /** Open hand over my token, closed while dragging it or panning, a pointer over a building; the plain arrow otherwise. */
  const [cursor, setCursor] = useState<'grab' | 'grabbing' | 'pointer' | null>(null);
  /** The roof under the pointer, and the building whose panel is open — both lit gold. -1 / null for none. */
  const [roof, setRoof] = useState(-1);
  /** The street or lane whose name is under the pointer, -1 for none. */
  const [overWay, setOverWay] = useState(-1);
  const [picked, setPicked] = useState<number | null>(null);
  const [pickedWay, setPickedWay] = useState<number | null>(null);
  /** Where a left press on open ground began — let go without moving off it, and it's a click. */
  const pressRef = useRef<{ x: number; y: number } | null>(null);
  /** While dragging my token: the hex it would drop on — or, over a house, its door — and the walk there in feet
   * (null with no way there). Null when not dragging. */
  const [hover, setHover] = useState<{ cell: Cell; ft: number | null } | null>(null);
  const pointAt = (e: React.PointerEvent): TownPoint => {
    const rect = canvasRef.current!.getBoundingClientRect(), { w, h } = size();
    return toWorld(camRef.current, w, h, e.clientX - rect.left, e.clientY - rect.top);
  };
  /** A press on my token itself, as drawn — not the hex it stands on, nor beside it. Never while it can't move. */
  const overMe = (e: React.PointerEvent) => {
    const me = drawnRef.current.tokens[player], rect = canvasRef.current!.getBoundingClientRect();
    return canMove && !!mine && !!me && Math.hypot(e.clientX - rect.left - me.x, e.clientY - rect.top - me.y) <= me.r;
  };
  /** The building under the pointer: a place's name first (names sit over other roofs), then a point of interest's marker,
   * then a roof. -1 for none — and for an unknown point of interest, which isn't drawn. */
  function buildingAt(e: React.PointerEvent): number {
    const rect = canvasRef.current!.getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top;
    const hit = (l: { x0: number; x1: number; y0: number; y1: number }) => x >= l.x0 && x <= l.x1 && y >= l.y0 && y <= l.y1;
    const label = drawnRef.current.labels.find(hit) ?? drawnRef.current.marks.find(hit);
    if (label) return label.building;
    const b = townBuildingAt(town.buildings, pointAt(e));
    return town.buildings[b]?.poi && !town.buildings[b]?.place ? -1 : b;
  }
  /** The pointer is on the missive board's icon. */
  const [overBoard, setOverBoard] = useState(false);
  const insideBoard = !!town.board && hub === town.board;
  function boardAt(e: React.PointerEvent): boolean {
    const box = drawnRef.current.board, rect = canvasRef.current!.getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top;
    return !!box && x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
  }
  /** The street or lane whose name is under the pointer (a `town.ways` index), or -1. */
  function streetAt(e: React.PointerEvent): number {
    const rect = canvasRef.current!.getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top;
    return drawnRef.current.streets.find(l => x >= l.x0 && x <= l.x1 && y >= l.y0 && y <= l.y1)?.way ?? -1;
  }
  function hoverAt(e: React.PointerEvent) {
    const c = townDropTarget(grid, townCellOf(grid, pointAt(e)));
    if (!mine || grid.cells[c.gy]?.[c.gx] !== 1) { setHover(null); return; }
    setHover(h => {
      if (h?.cell.gx === c.gx && h.cell.gy === c.gy) return h;
      const path = townPath(grid, mine, c);
      return { cell: c, ft: path ? townFeet(path.length) : null };
    });
  }
  function onPointerDown(e: React.PointerEvent) {
    presence.press(e);
    if (e.button === 0 && overMe(e)) {
      canvasRef.current?.setPointerCapture(e.pointerId);
      dragRef.current = pointAt(e);
      setCursor('grabbing');
      hoverAt(e);
      return;
    }
    // Right-drag pans; a left click picks a building (or puts its panel away).
    if (e.button === 0) { pressRef.current = { x: e.clientX, y: e.clientY }; return; }
    if (e.button !== 2) return;
    setCursor('grabbing');
    handlers.onPointerDown(e);
  }
  function onPointerMove(e: React.PointerEvent) {
    if (dragRef.current) {
      dragRef.current = pointAt(e);
      hoverAt(e);
      setStep(s => s + 1);
      return;
    }
    handlers.onPointerMove(e);
    if (cursor === 'grabbing') return; // panning
    // A street figure under the pointer shows its name.
    const rect = canvasRef.current!.getBoundingClientRect(), px = e.clientX - rect.left, py = e.clientY - rect.top;
    setOverFigure(overMe(e) ? -1 : drawnRef.current.figures.findIndex(f => Math.hypot(px - f.x, py - f.y) <= f.r));
    // The board's icon sits on its wall at any zoom, and wins the pointer over the roof under it.
    const onBoard = !overMe(e) && boardAt(e);
    setOverBoard(onBoard);
    if (onBoard) { setOverWay(-1); setRoof(-1); setCursor(insideBoard ? 'pointer' : null); return; }
    // Zoomed right out nothing lights or answers a click — a hit test per pointer move costs too much on a big city.
    if (camRef.current.zoom < STREETS_Z) { setOverWay(-1); setRoof(-1); setCursor(overMe(e) ? 'grab' : null); return; }
    // A street's name sits over roofs, so it wins the pointer.
    const way = overMe(e) ? -1 : streetAt(e);
    const b = overMe(e) || way >= 0 ? -1 : buildingAt(e);
    setOverWay(way);
    setRoof(b);
    setCursor(overMe(e) ? 'grab' : b >= 0 || way >= 0 ? 'pointer' : null);
  }
  function onPointerUp(e: React.PointerEvent) {
    setCursor(overMe(e) ? 'grab' : null);
    const press = pressRef.current;
    pressRef.current = null;
    const click = !!press && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5;
    if (click && boardAt(e)) { if (insideBoard) onReadBoard(); }
    else if (click && camRef.current.zoom >= STREETS_Z) {
      const way = streetAt(e);
      if (way >= 0) pickStreet(way); else pickBuilding(buildingAt(e));
    }
    if (!dragRef.current) return handlers.onPointerUp(e);
    // A drop on a house walks to its door — that's how you go in.
    const to = townDropTarget(grid, townCellOf(grid, pointAt(e)));
    dragRef.current = null;
    setHover(null);
    setStep(s => s + 1);
    if (mine && townPath(grid, mine, to)?.length) onMove(to);
  }
  function onPointerLeave() {
    presence.leave();
    setHover(null);
    setRoof(-1);
    setOverWay(-1);
    setOverBoard(false);
    if (!dragRef.current && cursor !== 'grabbing') setCursor(null);
  }

  /** Opens a building's panel — its place's details if the party knows it, else just "Undiscovered building". */
  function pickBuilding(b: number) {
    const place = town.buildings[b]?.place;
    setPickedWay(null);
    setPicked(b >= 0 ? b : null);
    onSelect(place ?? null);
  }
  /** Opens a street's panel: its houses, the places known on it, the streets it meets. */
  function pickStreet(way: number) {
    setPicked(null);
    setPickedWay(way);
    onSelect(null);
  }
  function closePanel() { setPicked(null); setPickedWay(null); onSelect(null); }
  // A party vote takes the screen: the place panel shuts for everyone when one opens.
  useEffect(() => on('vtt:poll:update', p => { if (!p.voters.length) closePanel(); }), []); // eslint-disable-line react-hooks/exhaustive-deps
  /** A place named in the panel (a parent, a place inside): its building, if it has one here. */
  function selectFromPanel(slug: string) {
    const b = town.buildings.findIndex(x => x.place === slug);
    setPickedWay(null);
    setPicked(b >= 0 ? b : null);
    onSelect(slug);
  }
  const pickedPlace = picked !== null ? town.buildings[picked]?.place : undefined;
  // What's under the pointer, in clear type: a street's name, or a building's name (if the party knows it) and address.
  const roofB = town.buildings[roof];
  // A point of interest stands on its street rather than at a house number.
  const roofWay = roofB?.way !== undefined ? town.ways?.[roofB.way]?.name : undefined;
  const roofAddress = !roofWay ? '' : roofB?.poi ? `on ${roofWay}` : roofB?.no !== undefined ? `${roofB.no} ${roofWay}` : '';
  const roofName = roofB?.place ? town.names[roofB.place] : undefined;
  const hoverName = overBoard ? (insideBoard ? 'Missive board' : 'Missive board — go inside to read it')
    : overWay >= 0 ? town.ways?.[overWay]?.name
    : roofB ? [roofName ?? 'Undiscovered building', roofAddress].filter(Boolean).join(' — ') : undefined;
  // An undiscovered building that becomes a place while its panel is open (someone walked in) shows the place.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (pickedPlace && pickedPlace !== selected) onSelect(pickedPlace); }, [pickedPlace]);

  // Zooming out with the wheel moves no pointer, so put out a lit roof or street here.
  useEffect(() => { if (camRef.current.zoom < STREETS_Z) { setRoof(-1); setOverWay(-1); setCursor(c => (c === 'pointer' ? null : c)); } }, [tick]);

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
      const partyColour = probeRef.current ? getComputedStyle(probeRef.current).getPropertyValue('--track').trim() : '#3b82f6';
      const now = performance.now();
      const tokens = Object.entries(positions).map(([name, cell]) => ({
        name,
        at: name === player && dragRef.current ? dragRef.current : drawnAt(name, cell, now),
        colour: party.includes(name) ? partyColour : OTHER_GROUP,
        img: imgsRef.current[name],
      }));
      const people = figures.map(f => ({ name: f.name, at: townPointOf(grid, f), img: f.portrait ? faceImgs.current[f.portrait] : undefined }));
      drawnRef.current = drawTownMap({ ctx, width, height, dpr, cam: camRef.current, town, hub, grid, goldRoofs: [roof, picked ?? -1, ...found].filter(b => b >= 0), litWay: overWay, litBoard: overBoard, tokens, figures: people, litFigure: overFigure, tone, hour, drag: mine && dragRef.current ? { from: mine, at: dragRef.current, to: hover?.cell ?? null, ft: hover?.ft ?? null } : null });
    });
    return () => cancelAnimationFrame(frameRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [town, hub, partyKey, tick, step, tone, hour, hover, roof, picked, overWay, overBoard, found, figures, overFigure]);

  return (
    <div className="town-map">
      <canvas
        ref={canvasRef}
        className={`world-map-canvas town-map-canvas${cursor ? ` town-map-canvas--${cursor}` : ''}`}
        tabIndex={0}
        role="img"
        aria-label={`Map of ${town.name}. Arrow keys pan, plus and minus zoom.`}
        {...handlers}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerLeave}
        onContextMenu={e => e.preventDefault()}
      />
      <canvas ref={weatherRef} className="map-weather" />
      <canvas ref={presence.layerRef} className="float-overlay" />
      {/* Track colours live in CSS (party-groups.css) — read back here for the canvas. */}
      <span hidden data-color={myTrack ?? 'blue'} ref={probeRef} />

      {picked !== null && (
        <LocationPanel
          detail={pickedPlace ? (detail?.slug === selected ? detail : null) : undefined}
          fallbackTitle="Undiscovered building"
          region={pickedPlace && detail?.slug === selected ? detail.region : undefined}
          bare={!pickedPlace}
          notes={pickedPlace ? detail?.notes ?? [] : []}
          onClose={closePanel}
          onSelect={selectFromPanel}
          onAddNote={onAddNote}
          host={panelHost}
        />
      )}

      {pickedWay !== null && town.ways?.[pickedWay] && (
        <LocationPanel detail={undefined} fallbackTitle={town.ways[pickedWay]!.name} region={{ slug: town.slug, name: town.name }} notes={[]} noNotes onClose={closePanel} onSelect={selectFromPanel} onAddNote={onAddNote} host={panelHost}>
          <StreetInfo town={town} way={pickedWay} onSelect={selectFromPanel} />
        </LocationPanel>
      )}

      {hoverName && <div className="town-map-hover-name">{hoverName}</div>}

      <div className="room-name-banner town-map-banner">
        <span className="town-map-tier">{town.tier === 'town' ? 'Town' : town.tier === 'city' ? 'City' : 'Capital'}</span>
        {town.name}
      </div>
    </div>
  );
}
