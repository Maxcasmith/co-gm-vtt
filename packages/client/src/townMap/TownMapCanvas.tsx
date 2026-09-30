import { useEffect, useRef } from 'react';
import type { GroupColor, PlayerTownMap } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { useMapCamera } from '../worldMap/useMapCamera.ts';
import { MAX_ZOOM, MIN_ZOOM, drawTownMap, fitZoom, placeCentre } from './drawTownMap.ts';

interface Props {
  town: PlayerTownMap;
  /** The place my group is at, if it's one of the town's. */
  hub: string | null;
  myTrack: GroupColor | undefined;
}

/** The town map — shown instead of the world map while my group is in a town. View only: the
 * Adventure Log moves the party around town. Drag to pan, wheel to zoom. */
export default function TownMapCanvas({ town, hub, myTrack }: Props) {
  const probeRef = useRef<HTMLSpanElement>(null);
  const frameRef = useRef(0);
  const { canvasRef, camRef, tick, size, moveTo, zoomBy, handlers } = useMapCamera({ minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM });

  /** Frame the whole town, centred on the party's building (or the town centre). */
  function frame() {
    const { w, h } = size();
    const at = placeCentre(town, hub) ?? { x: 0, y: 0 };
    moveTo({ x: at.x, y: at.y, zoom: Math.max(fitZoom(town, w, h), 1.2) });
  }
  function centreOnParty() {
    const at = placeCentre(town, hub);
    if (at) moveTo({ x: at.x, y: at.y });
  }
  // A new town frames itself; moving between its places keeps the view where it is.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(frame, [town.slug]);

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
      drawTownMap({ ctx, width, height, dpr, cam: camRef.current, town, hub, partyColour });
    });
    return () => cancelAnimationFrame(frameRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [town, hub, tick]);

  return (
    <div className="town-map">
      <canvas
        ref={canvasRef}
        className="world-map-canvas"
        tabIndex={0}
        role="img"
        aria-label={`Map of ${town.name}. Arrow keys pan, plus and minus zoom.`}
        {...handlers}
        onContextMenu={e => e.preventDefault()}
      />
      {/* Track colours live in CSS (party-groups.css) — read back here for the canvas. */}
      <span hidden data-color={myTrack ?? 'blue'} ref={probeRef} />

      <div className="world-map-route town-map-dock">
        <div className="town-map-title">
          <span className="world-map-dock-label">{town.tier === 'town' ? 'Town' : town.tier === 'city' ? 'City' : 'Capital'}</span>
          <span className="town-map-name">{town.name}</span>
          {hub && town.names[hub] && <span className="world-map-route-meta">at {town.names[hub]}</span>}
        </div>
        <div className="world-map-view" role="group" aria-label="Map view">
          <Button variant="ghost" color="secondary" size="sm" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.25)}>−</Button>
          <Button variant="ghost" color="secondary" size="sm" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>+</Button>
          <Button variant="ghost" color="secondary" size="sm" onClick={frame}>Whole town</Button>
          {placeCentre(town, hub) && <Button variant="ghost" color="secondary" size="sm" onClick={centreOnParty}>Party</Button>}
        </div>
      </div>
    </div>
  );
}
