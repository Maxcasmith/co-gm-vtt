import { useCallback, useRef, useState } from 'react';
import { hexDistance, hexKey, type GroupColor, type Hex, type LocationKind, type PaintTerrain, type WorldMapState } from 'shared';

export type WorldTool = 'paint' | 'erase' | 'road' | 'unroad' | 'settlement' | 'poi' | 'party';
/** What the GM pins on the world map: a settlement, or a point of interest (a `site`). A place inside a settlement is its
 * town map's, never the world map's. */
export type WorldPinKind = Extract<LocationKind, 'settlement' | 'site'>;

/** What's in the GM's hand on the world map: the tool, and what it lays down. */
export interface WorldHand {
  tool: WorldTool;
  terrain: PaintTerrain;
  /** Paint/erase reach, in hexes round the one clicked: 0 is one hex. */
  brush: number;
  /** What the Settlements and Points of Interest tools put down ('' none picked), lit for the players or not. */
  settlement: string;
  poi: string;
  revealed: boolean;
  track: GroupColor;
}

const START: WorldHand = { tool: 'paint', terrain: 'plains', brush: 0, settlement: '', poi: '', revealed: false, track: 'blue' };

/** Every hex within `reach` of `h`. */
function around(h: Hex, reach: number): Hex[] {
  const out: Hex[] = [];
  for (let q = -reach; q <= reach; q++) for (let r = -reach; r <= reach; r++) {
    const x = { q: h.q + q, r: h.r + r };
    if (hexDistance(x, h) <= reach) out.push(x);
  }
  return out;
}

/** One brush stroke (press to release): what each hex it touched held before it. */
interface Stroke { roads: boolean; before: Map<string, { hex: Hex; terrain: PaintTerrain | undefined; road: boolean }> }
/** Most strokes Ctrl+Z can step back through. */
const HISTORY = 50;

/** The edit that puts a stroke's hexes back as they were. */
function undoOps({ roads, before }: Stroke): unknown[] {
  const was = [...before.values()];
  if (roads) {
    return [true, false].flatMap(on => { const hexes = was.filter(w => w.road === on).map(w => w.hex); return hexes.length ? [{ op: 'road', hexes, on }] : []; });
  }
  const byTerrain = new Map<PaintTerrain | undefined, Hex[]>();
  for (const w of was) byTerrain.set(w.terrain, [...(byTerrain.get(w.terrain) ?? []), w.hex]);
  // Erasing or painting sea lifts a road (api worldMapEdit.ts): those go back after the paint.
  const lifted = was.filter(w => w.road).map(w => w.hex);
  return [
    ...[...byTerrain].map(([terrain, hexes]) => (terrain ? { op: 'paint', hexes, terrain } : { op: 'erase', hexes })),
    ...(lifted.length ? [{ op: 'road', hexes: lifted, on: true }] : []),
  ];
}

/** The world map editor's hand (docs/CO-GM.md, chunk 4a): a click on a hex becomes one change to the map (or a party
 * move), sent to the server, which says no if it can't be done. A party click on a settlement's hex goes into its town
 * (chunk 4b); "leaves town" puts the group back on the hex. */
export function useWorldMapEditor(send: (event: 'gm:world:edit' | 'gm:party:move', payload: unknown) => void, map: WorldMapState | null = null) {
  const [hand, setHand] = useState<WorldHand>(START);
  const set = useCallback((patch: Partial<WorldHand>) => setHand(h => ({ ...h, ...patch })), []);
  const edit = (op: unknown) => send('gm:world:edit', { ops: [op] });
  const strokes = useRef<Stroke[]>([]);

  /** Notes what `hexes` hold before the brush touches them: a press starts a stroke, a sweep adds to it. A hex already
   * in the stroke keeps its first reading.
   * shortcut: read from the last map the server sent, so a hex re-brushed before its first change comes back can read
   * stale; fine at hand speed, track pending edits if undo ever restores the wrong terrain. */
  const remember = (hexes: Hex[], dragged: boolean, roads: boolean) => {
    if (!dragged || !strokes.current.length) strokes.current = [...strokes.current.slice(-(HISTORY - 1)), { roads, before: new Map() }];
    const { before } = strokes.current[strokes.current.length - 1]!;
    for (const hex of hexes) {
      const key = hexKey(hex);
      if (!before.has(key)) before.set(key, { hex, terrain: map?.painted?.[key], road: !!map?.roads.includes(key) });
    }
  };
  /** Ctrl+Z: the last brush stroke undone. Pins and party moves aren't brush strokes, so they aren't in it. */
  const undo = () => {
    const stroke = strokes.current.pop();
    if (stroke) send('gm:world:edit', { ops: undoOps(stroke) });
  };

  /** `dragged`: a sweep with the button held. Only the brush tools (paint, erase, roads) follow it; a pin or a party
   * goes where the press was. */
  const onHex = (hex: Hex, dragged = false) => {
    if (dragged && (hand.tool === 'settlement' || hand.tool === 'poi' || hand.tool === 'party')) return;
    switch (hand.tool) {
      case 'paint': case 'erase': {
        const hexes = around(hex, hand.brush);
        remember(hexes, dragged, false);
        return edit(hand.tool === 'paint' ? { op: 'paint', hexes, terrain: hand.terrain } : { op: 'erase', hexes });
      }
      case 'road': case 'unroad':
        remember([hex], dragged, true);
        return edit({ op: 'road', hexes: [hex], on: hand.tool === 'road' });
      case 'settlement': case 'poi': {
        const slug = hand.tool === 'settlement' ? hand.settlement : hand.poi;
        if (!slug) return;
        // A settlement's "party knows of it" is chosen in the Settlements tab; the server reads it there.
        return edit(hand.tool === 'settlement' ? { op: 'pin', slug, hex, kind: 'settlement' } : { op: 'pin', slug, hex, kind: 'site', revealed: hand.revealed });
      }
      case 'party': {
        const town = Object.entries(map?.locations ?? {}).find(([, l]) => l.kind === 'settlement' && hexKey(l.hex) === hexKey(hex))?.[0];
        return send('gm:party:move', { track: hand.track, to: town ? { place: town } : { hex } });
      }
    }
  };
  return { hand, set, onHex, undo };
}
export type WorldMapEditorState = ReturnType<typeof useWorldMapEditor>;
