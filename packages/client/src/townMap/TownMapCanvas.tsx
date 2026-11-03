import { useEffect, useRef, useState } from 'react';
import type { EnvironmentVfx, GenreTone, GroupColor, PlayerTownMap, TownPoint } from 'shared';
import { toScreen, toWorld, useMapCamera } from '../worldMap/useMapCamera.ts';
import { useMapPresence } from '../canvas/remoteCursors.ts';
import { MAX_ZOOM, MIN_ZOOM, drawTownMap, fitZoom, placeCentre } from './drawTownMap.ts';
import { pathLength, pointAlong, streetPath } from './streetPath.ts';
import { useScreenVfx } from '../canvas/environmentVfx.ts';

interface Props {
  /** My character's name — colours my own pings. */
  player: string;
  town: PlayerTownMap;
  /** The place my group is at, if it's one of the town's. */
  hub: string | null;
  entrance?: TownPoint | null | undefined;
  myTrack: GroupColor | undefined;
  /** Names of everyone in my group — one token each. */
  party: string[];
  /** Character name → portrait URL. */
  tokenUrls: Record<string, string>;
  /** The campaign's sky (shared climate.ts skyAt), drawn over the whole map. */
  weather: EnvironmentVfx[];
  tone?: GenreTone | undefined;
  hour?: number | undefined;
}

/** The town map — shown instead of the world map while my group is in a town. View only: the
 * Adventure Log moves the party around town. Drag to pan, wheel or +/− to zoom. */
export default function TownMapCanvas({ player, town, hub, entrance, myTrack, party, tokenUrls, weather, tone, hour }: Props) {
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

  /** Frame the whole town, centred on the party's building (or the town centre). */
  function frame() {
    const { w, h } = size();
    const at = placeCentre(town, hub) ?? entrance ?? town.gates[0] ?? { x: 0, y: 0 };
    moveTo({ x: at.x, y: at.y, zoom: Math.max(fitZoom(town, w, h), 1.2) });
  }
  // A new town frames itself; moving between its places keeps the view where it is.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(frame, [town.slug]);

  // Portraits, keyed by character name; a redraw once each lands.
  const imgsRef = useRef<Record<string, HTMLImageElement>>({});
  useEffect(() => {
    for (const name of party) {
      const url = tokenUrls[name];
      if (!url || imgsRef.current[name]) continue;
      const img = new Image();
      img.onload = () => { imgsRef.current[name] = img; setStep(s => s + 1); };
      img.src = url;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partyKey, tokenUrls]);

  // Where the tokens stand: they walk the streets from the last place to the new one; a new town snaps.
  const partyAtRef = useRef<TownPoint | null>(null);
  const partySlugRef = useRef(town.slug);
  useEffect(() => {
    const to = placeCentre(town, hub) ?? entrance ?? town.gates[0] ?? null;
    const from = partyAtRef.current;
    if (!to || !from || partySlugRef.current !== town.slug) {
      partySlugRef.current = town.slug;
      partyAtRef.current = to && { x: to.x, y: to.y };
      setStep(s => s + 1);
      return;
    }
    const path = streetPath(town, from, to), length = pathLength(path);
    const ms = Math.min(4000, Math.max(800, length * 5));
    const start = performance.now();
    let raf = 0;
    const walk = (now: number) => {
      const t = Math.min(1, (now - start) / ms), e = t * t * (3 - 2 * t);
      partyAtRef.current = pointAlong(path, length * e);
      setStep(s => s + 1);
      if (t < 1) raf = requestAnimationFrame(walk);
    };
    raf = requestAnimationFrame(walk);
    return () => cancelAnimationFrame(raf);
  }, [town, hub, entrance?.x, entrance?.y]);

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
      const tokens = party.map(name => ({ name, img: imgsRef.current[name] }));
      drawTownMap({ ctx, width, height, dpr, cam: camRef.current, town, hub, partyAt: partyAtRef.current, tokens, partyColour, tone, hour });
    });
    return () => cancelAnimationFrame(frameRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [town, hub, partyKey, tick, step, tone, hour]);

  return (
    <div className="town-map">
      <canvas
        ref={canvasRef}
        className="world-map-canvas"
        tabIndex={0}
        role="img"
        aria-label={`Map of ${town.name}. Arrow keys pan, plus and minus zoom.`}
        {...handlers}
        onPointerDown={e => { handlers.onPointerDown(e); presence.press(e); }}
        onPointerLeave={presence.leave}
        onContextMenu={e => e.preventDefault()}
      />
      <canvas ref={weatherRef} className="map-weather" />
      <canvas ref={presence.layerRef} className="float-overlay" />
      {/* Track colours live in CSS (party-groups.css) — read back here for the canvas. */}
      <span hidden data-color={myTrack ?? 'blue'} ref={probeRef} />

      <div className="room-name-banner town-map-banner">
        <span className="town-map-tier">{town.tier === 'town' ? 'Town' : town.tier === 'city' ? 'City' : 'Capital'}</span>
        {town.name}
      </div>
    </div>
  );
}
