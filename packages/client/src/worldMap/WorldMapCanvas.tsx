import { useEffect, useMemo, useRef, useState } from 'react';
import type { EnvironmentVfx, GenreTone, GroupColor, Hex, LocationDetail, NotePayload, PlayerWorldMap, RoutePreview, Terrain } from 'shared';
import { GROUP_COLORS, MARCH_STEP_MS, MAX_MARCH_HOURS, SAFE_MARCH_HOURS, terrainHours, hexDistance, hexEquals, hexKey, hexToPixel, isWorldMapPoint, marchUsed, overtimeHours, trackTown } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { on } from '../events.ts';
import LocationPanel from './LocationPanel.tsx';
import { HEX, HEX_PICK_ZOOM, MAX_ZOOM, MIN_ZOOM, drawWorldMap, hexAtScreen, pinsByHex, planRoute, type HexInfo } from './drawWorldMap.ts';
import { toScreen, toWorld, useMapCamera } from './useMapCamera.ts';
import { useMapPresence } from '../canvas/remoteCursors.ts';
import { useScreenVfx } from '../canvas/environmentVfx.ts';
import { useEasedHour } from '../canvas/useEasedHour.ts';
import { TerrainIcon } from './TerrainIcon.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';

interface Props {
  /** Where the place panel renders — GamePage's right HUD rail. */
  panelHost?: HTMLElement | null;
  map: PlayerWorldMap;
  /** Terrain/region lookup for `map` (createHexInfo) — shared with route planning from the place panel. */
  info: HexInfo;
  player: string;
  myTrack: GroupColor | undefined;
  /** Tracks with someone on them — only these get a party token. */
  occupiedTracks: ReadonlySet<GroupColor>;
  /** Routes proposed in my group (mine included), as echoed back by the server. */
  previews: RoutePreview[];
  selected: string | null;
  /** The selected place's detail, null until it arrives. */
  detail: LocationDetail | null;
  /** Party notes written from a map — the open hex's show in its panel (filtered on `hex`). */
  mapNotes: NotePayload[];
  /** Why the group can't travel or search right now (no session, in town), if it can't. */
  travelBlocked: string | undefined;
  /** The campaign's sky (shared climate.ts skyAt), drawn over the whole map. */
  weather: EnvironmentVfx[];
  onSelect: (slug: string | null) => void;
  onPreview: (hexes: Hex[]) => void;
  onTravel: (hexes: Hex[]) => void;
  onSearch: () => void;
  /** Puts walking into the settlement the group stands outside of to a party vote. */
  onEnter: (slug: string) => void;
  /** `hex` is the open hex — the note is about it when no place is selected. */
  onAddNote: (text: string, hex: Hex | null) => void;
  /** Opens the World overlay — a map with continents only. */
  onOpenWorld?: (() => void) | undefined;
  /** The campaign's tone — the map's palette. */
  tone?: GenreTone | undefined;
  /** In-world hour, 0–24 — tints the map for dawn, dusk and night. */
  hour?: number | undefined;
}

const TERRAIN_LABEL: Record<Terrain, string> = { beach: 'Beach', plains: 'Plains', hills: 'Hills', forest: 'Forest', bog: 'Bog', mountain: 'Mountains', desert: 'Desert', water: 'Water', road: 'Road' };
const hoursText = (n: number) => `${n} hour${n === 1 ? '' : 's'}`;
/** One pip per march hour, split at the safe limit. */
const MARCH_PIPS = Array.from({ length: MAX_MARCH_HOURS }, (_, i) => i);

/** A trip or search waiting on the Forced march confirmation. */
type Pending = { hours: number; overtime: number; go: () => void };

/** The world hex map — the canvas outside combat and dungeons. Click a hex to open its panel (and
 * the place on it) and plan a route there; drag to pan, wheel to zoom. */
export default function WorldMapCanvas({ map, info, player, myTrack, occupiedTracks, previews, selected, detail, mapNotes, travelBlocked, weather, onSelect, onPreview, onTravel, onSearch, onEnter, onAddNote, onOpenWorld, tone, hour: clockHour, panelHost }: Props) {
  const probeRefs = useRef<Partial<Record<GroupColor, HTMLSpanElement | null>>>({});
  const frameRef = useRef(0);
  const previousMap = useRef<PlayerWorldMap | null>(null);
  const flashes = useRef<Array<{ hex: Hex; startedAt: number }>>([]);
  const [hover, setHover] = useState<Hex | null>(null);
  /** The hex last clicked — its popup shows until cancelled. */
  const [picked, setPicked] = useState<Hex | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const pins = useMemo(() => pinsByHex(map), [map]);
  const weatherRef = useRef<HTMLCanvasElement>(null);
  useScreenVfx(weatherRef, weather);
  const myHex = myTrack ? map.groupHexes[myTrack] : undefined;
  const savedMarch = myTrack ? map.marches?.[myTrack] : undefined;
  // Dusk falls while the march is drawn, not the instant the server's clock jumps.
  const hour = useEasedHour(clockHour, savedMarch?.walked.length ? savedMarch.startedAt + savedMarch.walked.length * MARCH_STEP_MS : 0);
  const remaining = myHex && savedMarch?.walked.length && hexEquals(myHex, savedMarch.walked.at(-1)!) ? savedMarch.remaining : undefined;
  const savedRoute = myHex && remaining?.length && planRoute(info, myHex, remaining.at(-1)!);
  const myPreview = previews.find(p => p.track === myTrack && p.player === player && p.hexes.length)
    ?? (savedRoute ? { ...savedRoute, hexes: remaining!, track: myTrack!, player } : undefined);
  const [marching, setMarching] = useState(false);

  // Other players' pointers and pings; the camera's own canvas maps between screen and world.
  const presence = useMapPresence({
    player,
    mapId: 'world',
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
  const { canvasRef, camRef, tick, size, moveTo, zoomBy, handlers } = useMapCamera({
    minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM,
    onHover: e => {
      presence.move(e.clientX, e.clientY);
      if (camRef.current.zoom < HEX_PICK_ZOOM) { setHover(null); return; }
      const h = hexAt(e); setHover(prev => (prev && prev.q === h.q && prev.r === h.r ? prev : h)); },
    // Every click plans a route there (your own hex: none) and opens the hex's panel, with the
    // place on it if there is one.
    onTap: e => {
      if (presence.pingedRef.current) return; // that press was a ping, not a click
      if (camRef.current.zoom < HEX_PICK_ZOOM) return;
      const h = hexAt(e);
      onSelect(pins.get(hexKey(h))?.[0] ?? null);
      setPicked(h);
      if (!myHex) return;
      onPreview(hexEquals(h, myHex) ? [] : planRoute(info, myHex, h)?.hexes ?? []);
    },
  });

  // Centre on my group when the map first loads and whenever it moves.
  const myHexKey = myHex ? hexKey(myHex) : '';
  function centreOnParty() {
    if (myHex) moveTo(hexToPixel(myHex, HEX));
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!savedMarch || Date.now() >= savedMarch.startedAt + savedMarch.walked.length * MARCH_STEP_MS) centreOnParty(); }, [myHexKey]);

  // Redraw on changes, and keep frames running while a committed march is moving.
  useEffect(() => {
    cancelAnimationFrame(frameRef.current);
    const previous = previousMap.current;
    if (previous && previous.seed === map.seed && previous !== map) {
      const now = Date.now();
      let panned = false;
      for (const [slug, location] of Object.entries(map.locations)) {
        if (previous.locations[slug] || !isWorldMapPoint(map, slug)) continue;
        // Reveal feedback lands when the party finishes the walk that uncovered it.
        const arrival = Math.max(now, ...Object.values(map.marches ?? {}).map(m => m ? m.startedAt + m.walked.length * MARCH_STEP_MS : now));
        flashes.current.push({ hex: location.hex, startedAt: arrival });
        // Heard of, not walked past (no march under way): the view goes to it, so nobody has to hunt for it.
        if (!panned && arrival === now) { moveTo(hexToPixel(location.hex, HEX)); panned = true; }
      }
    }
    previousMap.current = map;
    const draw = () => {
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
      const partyPositions: Partial<Record<GroupColor, { x: number; y: number }>> = {};
      let animating = false;
      let mineMoving = false;
      for (const track of GROUP_COLORS) {
        const march = map.marches?.[track];
        if (!march?.walked.length || !map.groupHexes[track] || !hexEquals(map.groupHexes[track]!, march.walked.at(-1)!)) continue;
        const progress = Math.max(0, (Date.now() - march.startedAt) / MARCH_STEP_MS);
        if (progress >= march.walked.length) {
          if (track === myTrack && marching) Object.assign(camRef.current, hexToPixel(march.walked.at(-1)!, HEX));
          continue;
        }
        animating = true;
        const step = Math.floor(progress), t = progress - step;
        const a = hexToPixel(step === 0 ? march.from : march.walked[step - 1]!, HEX);
        const b = hexToPixel(march.walked[step]!, HEX);
        partyPositions[track] = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        if (track === myTrack) { mineMoving = true; camRef.current.x = partyPositions[track]!.x; camRef.current.y = partyPositions[track]!.y; }
      }
      setMarching(mineMoving);
      flashes.current = flashes.current.filter(flash => Date.now() < flash.startedAt + 900);
      const discoveryFlashes = flashes.current.map(flash => ({ hex: flash.hex, progress: (Date.now() - flash.startedAt) / 900 })).filter(flash => flash.progress >= 0);
      drawWorldMap({ discoveryFlashes, partyPositions, ctx, width, height, cam: camRef.current, map, info, pins, trackColours, myTrack, occupiedTracks, previews, selected, hover, picked, tone, hour });
      if (animating || flashes.current.length) frameRef.current = requestAnimationFrame(draw);
    };
    frameRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frameRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, info, pins, myTrack, occupiedTracks, previews, selected, hover, picked, tick, tone, hour]);

  function hexAt(e: { clientX: number; clientY: number }) {
    const rect = canvasRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const { w, h } = size();
    return hexAtScreen(camRef.current, w, h, e.clientX - rect.left, e.clientY - rect.top);
  }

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
  const crossHours = ({ terrain, snowy }: { terrain: Terrain; snowy: boolean }) => terrain === 'water' ? 0 : terrainHours(terrain, snowy);
  // Nothing left to find on a hex whose settlement or site the group already knows: no Search there.
  const knownPlaceHere = !!myHex && Object.values(map.locations).some(l => l.kind !== 'region' && hexEquals(l.hex, myHex));
  const canSearch = onMyHex && !knownPlaceHere;
  const searchHours = myHex ? crossHours(info(myHex)) : 0;
  const placesThere = shown ? Object.values(map.locations).filter(l => l.kind !== 'region' && hexEquals(l.hex, shown)) : [];
  const inSight = !!shown && !!myHex && hexDistance(myHex, shown) <= 1;
  const sightText = placesThere.length
    ? `${inSight ? 'You can see' : 'Known here'}: ${placesThere.map(l => l.name).join(', ')}`
    : inSight ? 'Nothing of note in sight' : 'Too far to make out';
  // The settlement the group stands outside of (on its hex after leaving) — it can walk back in.
  const townHere = onMyHex && !trackTown(map, myTrack!) ? Object.entries(map.locations).find(([, l]) => l.kind === 'settlement' && hexEquals(l.hex, myHex!))?.[0] : undefined;
  const regionName = shownInfo?.region ? map.locations[shownInfo.region]?.name : undefined;

  function closePanel() { setPicked(null); onSelect(null); onPreview([]); }
  // A party vote takes the screen: the place panel shuts for everyone when one opens.
  useEffect(() => on('vtt:poll:update', p => { if (!p.voters.length) closePanel(); }), []); // eslint-disable-line react-hooks/exhaustive-deps
  /** Runs `go`, or asks first when it would take the group past a safe day's march. */
  function withMarchCheck(hours: number, go: () => void) {
    const overtime = overtimeHours(used, hours);
    if (overtime > 0) setPending({ hours, overtime, go }); else go();
  }
  /** Hours the planned trip (or a search, on your own hex) would take — lit on the March meter. */
  const planned = route ? route.hours : canSearch ? searchHours : 0;
  const tooTired = (hours: number) => used + hours > MAX_MARCH_HOURS;
  const blockedReason = (hours: number) => (marching ? 'The group is marching' : travelBlocked) ?? (tooTired(hours) ? 'Too exhausted — the group needs a long rest' : undefined);

  return (
    <div className={`world-map${map.world ? ' world-map--seas' : ''}`}>
      <canvas
        ref={canvasRef}
        className="world-map-canvas"
        tabIndex={0}
        role="application"
        aria-label="World map. Arrow keys pan, plus and minus zoom. Click a hex to see it and plan a route there."
        {...handlers}
        onPointerDown={e => { handlers.onPointerDown(e); presence.press(e); }}
        onPointerLeave={() => { setHover(null); presence.leave(); }}
        onContextMenu={e => e.preventDefault()}
      />
      <canvas ref={weatherRef} className="map-weather" />
      <canvas ref={presence.layerRef} className="float-overlay" />
      {/* Track colours live in CSS (party-groups.css) — read back here for the canvas. */}
      {GROUP_COLORS.map(c => <span key={c} hidden data-color={c} ref={el => { probeRefs.current[c] = el; }} />)}

      {(selected || (shown && shownInfo)) && (
        <LocationPanel
          detail={selected ? detail : undefined}
          fallbackTitle={placesThere[0]?.name ?? (shownInfo ? TERRAIN_LABEL[shownInfo.terrain] : '…')}
          region={shownInfo?.region && regionName ? { slug: shownInfo.region, name: regionName } : undefined}
          onClose={closePanel}
          onSelect={onSelect}
          notes={selected ? detail?.notes ?? [] : shown ? mapNotes.filter(n => n.hex && hexEquals(n.hex, shown)) : []}
          onAddNote={text => onAddNote(text, shown)}
          host={panelHost}
        >
          {shownInfo && (
            <div className="place-panel-facts">
              <span className="place-panel-terrain"><TerrainIcon terrain={shownInfo.terrain} snowy={shownInfo.snowy} />{shownInfo.snowy ? `Snowy ${TERRAIN_LABEL[shownInfo.terrain].toLowerCase()}` : TERRAIN_LABEL[shownInfo.terrain]} · {shownInfo.terrain === 'water' ? 'impassable' : `${hoursText(crossHours(shownInfo))} to cross`}{shownInfo.rivers.some(Boolean) && ' · riverside'}</span>
              <span>{sightText}</span>
            </div>
          )}
        </LocationPanel>
      )}

      <div className="world-map-route">
        <div className="world-map-route-text" role="status">
          {route && <span className="world-map-route-meta"><span className="world-map-dock-label">Route</span> {route.hexes.length} league{route.hexes.length === 1 ? '' : 's'} · {hoursText(route.hours)}</span>}
          {canSearch && searchHours > 0 && <span className="world-map-route-meta"><span className="world-map-dock-label">Search</span> {hoursText(searchHours)}</span>}
          {tooTired(planned) ? (
            <span className="world-map-route-warn">Too exhausted — the group needs a long rest</span>
          ) : overtimeHours(used, planned) > 0 && (
            <span className="world-map-route-warn">Warning: overexerting yourself risks Exhaustion</span>
          )}
        </div>
        {myTrack && (
          <Tooltip as="div" text={`Hours travelled or searched since the last long rest. Past ${SAFE_MARCH_HOURS}, each hour risks Exhaustion; ${MAX_MARCH_HOURS} is the limit.`} className="world-map-march" role="meter" aria-label="March" aria-valuemin={0} aria-valuemax={MAX_MARCH_HOURS} aria-valuenow={used}
>
            <span className="world-map-march-label">
            <span className="world-map-dock-label">March</span>
            <span>{Math.min(used, SAFE_MARCH_HOURS)} / {SAFE_MARCH_HOURS} h{used > SAFE_MARCH_HOURS && <span className="world-map-route-warn"> · forced +{used - SAFE_MARCH_HOURS}</span>}</span>
          </span>
            <span className="world-map-march-pips">
              {MARCH_PIPS.map(i => (
                <span key={i} className={`world-map-march-pip${i >= SAFE_MARCH_HOURS ? ' world-map-march-pip--forced' : ''}${i < used ? ' world-map-march-pip--used' : i < used + planned ? ' world-map-march-pip--planned' : ''}`} />
              ))}
            </span>
          </Tooltip>
        )}
        <div className="world-map-route-footer">
          <div className="world-map-view" role="group" aria-label="Map view">
            <Button variant="outline" color="secondary" size="sm" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.25)}>−</Button>
            <Button variant="outline" color="secondary" size="sm" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>+</Button>
            {myHex && <Button variant="outline" color="secondary" size="sm" onClick={centreOnParty}>Party</Button>}
            {onOpenWorld && <Button variant="outline" color="secondary" size="sm" onClick={onOpenWorld}>World</Button>}
          </div>
          <div className="world-map-route-actions">
            {canSearch && (
              <Tooltip as={Button} text={blockedReason(searchHours)} size="sm" disabled={!!blockedReason(searchHours)} onClick={() => withMarchCheck(searchHours, onSearch)}>
                Search ({hoursText(searchHours)})
              </Tooltip>
            )}
            {townHere && (
              <Tooltip as={Button} text={marching ? 'The group is marching' : travelBlocked} size="sm" disabled={marching || !!travelBlocked}
                onClick={() => { setPicked(null); onEnter(townHere); }}>
                Enter
              </Tooltip>
            )}
            {route && (
              <Tooltip as={Button} text={blockedReason(route.hours)} size="sm" disabled={!!blockedReason(route.hours)}
                onClick={() => withMarchCheck(route.hours, () => { setPicked(null); onTravel(route.hexes); })}>
                {marching ? 'Marching…' : remaining?.length ? 'Resume march' : 'March'}
              </Tooltip>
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
