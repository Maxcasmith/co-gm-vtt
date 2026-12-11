import { useEffect, useMemo, useRef, useState } from 'react';
import { GROUP_COLORS, hexKey, playerWorldMap, type GroupColor, type Hex, type PlayerWorldMap, type WorldMapState } from 'shared';
import { HEX_PICK_ZOOM, MAX_ZOOM, MIN_ZOOM, createHexInfo, drawWorldMap, hexAtScreen, pinsByHex } from '../worldMap/drawWorldMap.ts';
import { useMapCamera } from '../worldMap/useMapCamera.ts';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';
import type { WorldLayer } from './useWorldMapEditor.ts';
import { drawFactions } from './drawFactions.ts';

interface Props {
  /** The whole map, hidden places and all; null before the first edit (drawn as open sea). */
  map: WorldMapState | null;
  /** `dragged`: reached by holding the button and sweeping, not by the press itself. */
  onHex: (hex: Hex, dragged: boolean) => void;
  /** Ctrl+Z (Cmd+Z): take back the last brush stroke. */
  onUndo: () => void;
  /** The left button let go: ends a Select drag. */
  onRelease: () => void;
  /** The hex marked as picked: the Select tool's place, or where it's being dragged. */
  picked: Hex | null;
  /** The Select tool in hand: the plain arrow, not the pencil. */
  selecting: boolean;
  /** The layer shown: the land, or the factions' territories over it, faded. */
  layer: WorldLayer;
  onLayer: (layer: WorldLayer) => void;
  /** The GM's factions: names for the territories' labels. */
  factions: { slug: string; name: string; colour?: string | undefined }[];
}

const LAYERS: { layer: WorldLayer; label: string; letter: string }[] = [{ layer: 'world', label: 'World Map', letter: 'W' }, { layer: 'faction', label: 'Factions', letter: 'F' }];

const EMPTY: WorldMapState = { seed: 'blank', blank: true, painted: {}, roads: [], locations: {}, groupHexes: {} };
const NO_PREVIEWS: never[] = [];

/** The GM's world map (docs/CO-GM.md, chunk 4a): the players' drawing of it, with every place shown, and a click on a
 * hex handed to the editor's tool. Left-drag paints, right-drag pans, the wheel zooms. */
export default function GmWorldCanvas({ map, onHex, onUndo, onRelease, picked, selecting, layer, onLayer, factions }: Props) {
  const probeRefs = useRef<Partial<Record<GroupColor, HTMLSpanElement | null>>>({});
  const [hover, setHover] = useState<Hex | null>(null);
  const lastPainted = useRef('');
  const [panning, setPanning] = useState(false);
  // The GM sees every place, lit or not: the players' view of the map with all of them put back.
  const shown: PlayerWorldMap = useMemo(() => { const m = map ?? EMPTY; return { ...playerWorldMap(m), locations: m.locations }; }, [map]);
  const info = useMemo(() => createHexInfo(shown), [shown]);
  const pins = useMemo(() => pinsByHex(shown), [shown]);
  const occupied = useMemo(() => new Set(Object.keys(shown.groupHexes) as GroupColor[]), [shown]);
  const factionsBySlug = useMemo(() => new Map(factions.map(f => [f.slug, f])), [factions]);

  const hexAt = (e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const { w, h } = size();
    return hexAtScreen(camRef.current, w, h, e.clientX - rect.left, e.clientY - rect.top);
  };
  const { canvasRef, camRef, tick, size, handlers } = useMapCamera({
    minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM,
    onHover: e => { const h = camRef.current.zoom < HEX_PICK_ZOOM ? null : hexAt(e); setHover(prev => (prev && h && hexKey(prev) === hexKey(h) ? prev : h)); },
    // Left button held paints every hex it crosses (once each); right-drag pans.
    onPaint: (e, first) => {
      if (camRef.current.zoom < HEX_PICK_ZOOM) return;
      const h = hexAt(e), key = hexKey(h);
      if (!first && key === lastPainted.current) return;
      lastPainted.current = key;
      onHex(h, !first);
    },
  });

  // Ctrl+Z anywhere on the page while the map is up — but a text field keeps its own undo.
  const undoRef = useRef(onUndo);
  undoRef.current = onUndo;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      undoRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (canvas.width !== Math.round(width * dpr)) { canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const trackColours: Partial<Record<GroupColor, string>> = {};
    for (const c of GROUP_COLORS) { const el = probeRefs.current[c]; if (el) trackColours[c] = getComputedStyle(el).getPropertyValue('--track').trim(); }
    drawWorldMap({ ctx, width, height, cam: camRef.current, map: shown, info, pins, trackColours, myTrack: undefined, occupiedTracks: occupied, previews: NO_PREVIEWS, selected: null, hover, picked });
    if (layer === 'faction') drawFactions({ ctx, width, height, cam: camRef.current, territory: map?.factions ?? {}, factions: factionsBySlug });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, info, pins, occupied, hover, tick, layer, factionsBySlug, picked]);

  return (
    // Past the drawn hexes: open sea, except on an old unbounded map, where the land runs on.
    <div className={`gm-map gm-world-canvas${map && !map.blank && !map.world ? ' gm-world-canvas--land' : ''}`}>
      {/* Pencil cursor to paint; a grabbing hand while the right button pans (CSS :active only sees the left one). */}
      <canvas ref={canvasRef} className={`world-map-canvas${panning ? ' world-map-canvas--panning' : ''}${selecting ? ' world-map-canvas--select' : ''}`} tabIndex={0} aria-label="World map"
        {...handlers}
        onPointerDown={e => { if (e.button === 2) setPanning(true); handlers.onPointerDown(e); }}
        onPointerUp={e => { setPanning(false); handlers.onPointerUp(e); if (e.button === 0) onRelease(); }} />
      <div className="gm-map-layers" role="toolbar" aria-label="Map layer">
        {LAYERS.map(l => (
          <Tooltip as="button" key={l.layer} type="button" text={l.label} aria-label={l.label} className="gm-map-layer" aria-pressed={layer === l.layer} onClick={() => onLayer(l.layer)}>{l.letter}</Tooltip>
        ))}
      </div>
      {/* Track colours live in CSS (party-groups.css) — read back here for the canvas. */}
      {GROUP_COLORS.map(c => <span key={c} hidden data-color={c} ref={el => { probeRefs.current[c] = el; }} />)}
    </div>
  );
}
