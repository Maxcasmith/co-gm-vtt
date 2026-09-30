import { useEffect, useMemo, useRef, useState } from 'react';
import type { GroupColor, Hex, LocationDetail, NotePayload, PlayerWorldMap, RoutePreview, Terrain } from 'shared';
import { GROUP_COLORS, MAX_MARCH_HOURS, SAFE_MARCH_HOURS, TRAVEL_HOURS, hexDistance, hexEquals, hexKey, hexToPixel, marchUsed, overtimeHours } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { on } from '../events.ts';
import LocationPanel from './LocationPanel.tsx';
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
  /** The selected place's detail, null until it arrives. */
  detail: LocationDetail | null;
  /** Party notes about empty hexes — the open hex's show in its panel. */
  hexNotes: NotePayload[];
  canTravel: boolean;
  onSelect: (slug: string | null) => void;
  onPreview: (hexes: Hex[]) => void;
  onTravel: (hexes: Hex[]) => void;
  onSearch: () => void;
  /** `hex` is the open hex — the note is about it when no place is selected. */
  onAddNote: (text: string, hex: Hex | null) => void;
}

const DRAG_PX = 4;
const TERRAIN_LABEL: Record<Terrain, string> = { plains: 'Plains', hills: 'Hills', forest: 'Forest', bog: 'Bog', mountain: 'Mountains', water: 'Water', road: 'Road' };
const hoursText = (n: number) => `${n} hour${n === 1 ? '' : 's'}`;
/** One pip per march hour, split at the safe limit. */
const MARCH_PIPS = Array.from({ length: MAX_MARCH_HOURS }, (_, i) => i);

/** A trip or search waiting on the Forced march confirmation. */
type Pending = { hours: number; overtime: number; go: () => void };

/** The world hex map — the canvas outside combat and dungeons. Click a hex to open its panel (and
 * the place on it) and plan a route there; drag to pan, wheel to zoom. */
export default function WorldMapCanvas({ map, info, player, myTrack, previews, selected, detail, hexNotes, canTravel, onSelect, onPreview, onTravel, onSearch, onAddNote }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const probeRefs = useRef<Partial<Record<GroupColor, HTMLSpanElement | null>>>({});
  const camRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const dragRef = useRef<{ sx: number; sy: number; cx: number; cy: number; moved: boolean } | null>(null);
  const frameRef = useRef(0);
  const [hover, setHover] = useState<Hex | null>(null);
  const [camTick, setCamTick] = useState(0);
  /** The hex last clicked — its popup shows until cancelled. */
  const [picked, setPicked] = useState<Hex | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const pins = useMemo(() => pinsByHex(map), [map]);
  const myHex = myTrack ? map.groupHexes[myTrack] : undefined;
  const myPreview = previews.find(p => p.track === myTrack && p.player === player && p.hexes.length);

  // Centre on my group when the map first loads and whenever it moves.
  const myHexKey = myHex ? hexKey(myHex) : '';
  function centreOnParty() {
    if (!myHex) return;
    const p = hexToPixel(myHex, HEX);
    camRef.current = { ...camRef.current, x: p.x, y: p.y };
    setCamTick(t => t + 1);
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(centreOnParty, [myHexKey]);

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
      drawWorldMap({ ctx, width, height, cam: camRef.current, map, info, pins, trackColours, myTrack, previews, selected, hover, picked });
    });
    return () => cancelAnimationFrame(frameRef.current);
  }, [map, info, pins, myTrack, previews, selected, hover, picked, camTick]);

  useEffect(() => {
    const redraw = () => setCamTick(t => t + 1);
    window.addEventListener('resize', redraw);
    const off = on('vtt:dev:redraw', redraw);
    return () => { window.removeEventListener('resize', redraw); off(); };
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
    // Every click plans a route there (your own hex: none) and opens the hex's panel, with the
    // place on it if there is one.
    const h = hexAt(e);
    onSelect(pins.get(hexKey(h))?.[0] ?? null);
    setPicked(h);
    if (!myHex) return;
    onPreview(hexEquals(h, myHex) ? [] : planRoute(info, myHex, h)?.hexes ?? []);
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

  // The action bar follows the clicked hex, or a route the server handed back (the rest of a trip
  // that stopped at a discovery).
  const target = picked ?? myPreview?.hexes.at(-1) ?? null;
  const used = myTrack ? marchUsed(map, myTrack) : 0;
  const onMyHex = !!target && !!myHex && hexEquals(target, myHex);
  // Planned here too, so the bar doesn't blank out while the server echoes the preview back.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pickedRoute = useMemo(() => picked && myHex && !hexEquals(picked, myHex) ? planRoute(info, myHex, picked) : null, [info, myHexKey, picked]);
  // myPreview is only ever a non-empty route (see its find above), so its last hex exists.
  const route = onMyHex || !target ? undefined
    : myPreview && hexEquals(myPreview.hexes.at(-1)!, target) ? myPreview : pickedRoute ?? undefined;
  // The panel follows the selected place (it may be picked from another place's panel), else the
  // target. A region has no one hex, so its panel shows no hex facts.
  const selectedLoc = selected ? map.locations[selected] : undefined;
  const shown = selectedLoc?.kind === 'region' ? null : selectedLoc?.hex ?? target;
  const shownInfo = shown ? info(shown) : null;
  const searchHours = myHex && info(myHex).terrain !== 'water' ? TRAVEL_HOURS[info(myHex).terrain as Exclude<Terrain, 'water'>] : 0;
  const placesThere = shown ? Object.values(map.locations).filter(l => l.kind !== 'region' && hexEquals(l.hex, shown)) : [];
  const inSight = !!shown && !!myHex && hexDistance(myHex, shown) <= 1;
  const sightText = placesThere.length
    ? `${inSight ? 'You can see' : 'Known here'}: ${placesThere.map(l => l.name).join(', ')}`
    : inSight ? 'Nothing of note in sight' : 'Too far to make out';
  const regionName = shownInfo?.region ? map.locations[shownInfo.region]?.name : undefined;

  function closePanel() { setPicked(null); onSelect(null); onPreview([]); }
  /** Runs `go`, or asks first when it would take the group past a safe day's march. */
  function withMarchCheck(hours: number, go: () => void) {
    const overtime = overtimeHours(used, hours);
    if (overtime > 0) setPending({ hours, overtime, go }); else go();
  }
  /** Hours the planned trip (or a search, on your own hex) would take — lit on the March meter. */
  const planned = route ? route.hours : onMyHex ? searchHours : 0;
  const tooTired = (hours: number) => used + hours > MAX_MARCH_HOURS;
  const blockedReason = (hours: number) => !canTravel ? 'Start the session to travel' : tooTired(hours) ? 'Too exhausted — the group needs a long rest' : undefined;

  return (
    <div className="world-map">
      <canvas
        ref={canvasRef}
        className="world-map-canvas"
        tabIndex={0}
        role="application"
        aria-label="World map. Arrow keys pan, plus and minus zoom. Click a hex to see it and plan a route there."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
        onKeyDown={onKeyDown}
        onContextMenu={e => e.preventDefault()}
      />
      {/* Track colours live in CSS (party-groups.css) — read back here for the canvas. */}
      {GROUP_COLORS.map(c => <span key={c} hidden data-color={c} ref={el => { probeRefs.current[c] = el; }} />)}

      {(selected || (shown && shownInfo)) && (
        <LocationPanel
          detail={selected ? detail : undefined}
          fallbackTitle={placesThere[0]?.name ?? (shownInfo ? TERRAIN_LABEL[shownInfo.terrain] : '…')}
          region={shownInfo?.region && regionName ? { slug: shownInfo.region, name: regionName } : undefined}
          onClose={closePanel}
          onSelect={onSelect}
          notes={selected ? detail?.notes ?? [] : shown ? hexNotes.filter(n => n.hex && hexEquals(n.hex, shown)) : []}
          onAddNote={text => onAddNote(text, shown)}
        >
          {shownInfo && (
            <div className="place-panel-facts">
              <span>{TERRAIN_LABEL[shownInfo.terrain]} · {shownInfo.terrain === 'water' ? 'impassable' : `${hoursText(TRAVEL_HOURS[shownInfo.terrain as Exclude<Terrain, 'water'>])} to cross`}</span>
              <span>{sightText}</span>
            </div>
          )}
        </LocationPanel>
      )}

      <div className="world-map-route">
        <div className="world-map-route-text" role="status">
          {route && <span className="world-map-route-meta"><span className="world-map-dock-label">Route</span> {route.hexes.length} league{route.hexes.length === 1 ? '' : 's'} · {hoursText(route.hours)}</span>}
          {onMyHex && searchHours > 0 && <span className="world-map-route-meta"><span className="world-map-dock-label">Search</span> {hoursText(searchHours)}</span>}
          {tooTired(route ? route.hours : searchHours) ? (
            <span className="world-map-route-warn">Too exhausted — the group needs a long rest</span>
          ) : overtimeHours(used, planned) > 0 && (
            <span className="world-map-route-warn">Warning: overexerting yourself risks Exhaustion</span>
          )}
        </div>
        {myTrack && (
          <div className="world-map-march" role="meter" aria-label="March" aria-valuemin={0} aria-valuemax={MAX_MARCH_HOURS} aria-valuenow={used}
            title={`Hours travelled or searched since the last long rest. Past ${SAFE_MARCH_HOURS}, each hour risks Exhaustion; ${MAX_MARCH_HOURS} is the limit.`}>
            <span className="world-map-march-label">
            <span className="world-map-dock-label">March</span>
            <span>{Math.min(used, SAFE_MARCH_HOURS)} / {SAFE_MARCH_HOURS} h{used > SAFE_MARCH_HOURS && <span className="world-map-route-warn"> · forced +{used - SAFE_MARCH_HOURS}</span>}</span>
          </span>
            <span className="world-map-march-pips">
              {MARCH_PIPS.map(i => (
                <span key={i} className={`world-map-march-pip${i >= SAFE_MARCH_HOURS ? ' world-map-march-pip--forced' : ''}${i < used ? ' world-map-march-pip--used' : i < used + planned ? ' world-map-march-pip--planned' : ''}`} />
              ))}
            </span>
          </div>
        )}
        <div className="world-map-route-footer">
          <div className="world-map-view" role="group" aria-label="Map view">
            <Button variant="ghost" color="secondary" size="sm" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.25)}>−</Button>
            <Button variant="ghost" color="secondary" size="sm" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>+</Button>
            {myHex && <Button variant="ghost" color="secondary" size="sm" onClick={centreOnParty}>Party</Button>}
          </div>
          <div className="world-map-route-actions">
            {onMyHex && (
              <Button size="sm" disabled={!!blockedReason(searchHours)} title={blockedReason(searchHours)} onClick={() => withMarchCheck(searchHours, onSearch)}>
                Search ({hoursText(searchHours)})
              </Button>
            )}
            {route && (
              <Button size="sm" disabled={!!blockedReason(route.hours)} title={blockedReason(route.hours)}
                onClick={() => withMarchCheck(route.hours, () => { setPicked(null); onTravel(route.hexes); })}>
                Travel
              </Button>
            )}
          </div>
        </div>
      </div>

      {pending && (
        <div className="modal-overlay" onClick={() => setPending(null)}>
          <dialog className="modal" open aria-labelledby="forced-march-title" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title" id="forced-march-title">Forced march</h2>
              <p className="modal-hint">
                This takes the group {hoursText(pending.overtime)} past a safe day's march of {SAFE_MARCH_HOURS} hours.
                For each hour past {SAFE_MARCH_HOURS}, every member has a 50% chance of gaining a level of Exhaustion
                (−2 to every d20 test and −5 ft speed per level; level 6 is death). A long rest clears the march and one level.
              </p>
            </div>
            <div className="modal-actions">
              <Button variant="outline" color="secondary" onClick={() => setPending(null)}>Turn back</Button>
              <Button onClick={() => { pending.go(); setPending(null); }}>Press on</Button>
            </div>
          </dialog>
        </div>
      )}

    </div>
  );
}
