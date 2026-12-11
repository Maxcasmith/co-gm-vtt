import { useCallback, useRef, useState } from 'react';
import { hexDistance, hexKey, isWorldMapPoint, type GroupColor, type Hex, type LocationKind, type PaintTerrain, type WorldMapState } from 'shared';

export type WorldTool = 'select' | 'paint' | 'erase' | 'road' | 'unroad' | 'settlement' | 'poi' | 'party' | 'faction' | 'unfaction';
/** What the world map window shows: the land, or the factions' territories over a faded land. */
export type WorldLayer = 'world' | 'faction';
/** What the GM pins on the world map: a settlement, or a point of interest (a `site`). A place inside a settlement is its
 * town map's, never the world map's. */
export type WorldPinKind = Extract<LocationKind, 'settlement' | 'site'>;

/** What's in the GM's hand on the world map: the tool, and what it lays down. */
export interface WorldHand {
  layer: WorldLayer;
  tool: WorldTool;
  terrain: PaintTerrain;
  /** Paint/erase reach, in hexes round the one clicked: 0 is one hex. */
  brush: number;
  /** What the Settlements and Points of Interest tools put down ('' none picked), lit for the players or not. */
  settlement: string;
  poi: string;
  revealed: boolean;
  track: GroupColor;
  /** The faction the Faction brush paints ('' none picked). */
  faction: string;
  /** What the Select tool picked: a settlement or point of interest on the map, or a party group's marker ('' none;
   * never both). */
  selected: string;
  group: GroupColor | '';
}

const START: WorldHand = { layer: 'world', faction: '', selected: '', group: '', tool: 'paint', terrain: 'plains', brush: 0, settlement: '', poi: '', revealed: false, track: 'blue' };

/** Every hex within `reach` of `h`. */
function around(h: Hex, reach: number): Hex[] {
  const out: Hex[] = [];
  for (let q = -reach; q <= reach; q++) for (let r = -reach; r <= reach; r++) {
    const x = { q: h.q + q, r: h.r + r };
    if (hexDistance(x, h) <= reach) out.push(x);
  }
  return out;
}

/** One brush stroke (press to release): what each hex it touched held before it, on the layer it painted. */
type StrokeKind = 'terrain' | 'roads' | 'faction';
interface Stroke { kind: StrokeKind; before: Map<string, { hex: Hex; terrain: PaintTerrain | undefined; road: boolean; faction: string | undefined }> }
/** A place moved or taken off the map: the edit that puts it back. */
interface PlaceStep { ops: unknown[] }
/** A group moved: where it was (in a town, or on a hex), to move it back. */
interface GroupStep { track: GroupColor; to: { place: string } | { hex: Hex } }
/** Most steps Ctrl+Z can step back through. */
const HISTORY = 50;

/** The edit that puts a stroke's hexes back as they were. */
function undoOps({ kind, before }: Stroke): unknown[] {
  const was = [...before.values()];
  if (kind === 'faction') {
    const byFaction = new Map<string | null, Hex[]>();
    for (const w of was) byFaction.set(w.faction ?? null, [...(byFaction.get(w.faction ?? null) ?? []), w.hex]);
    return [...byFaction].map(([faction, hexes]) => ({ op: 'faction', hexes, faction }));
  }
  if (kind === 'roads') {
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
  const strokes = useRef<(Stroke | PlaceStep | GroupStep)[]>([]);
  const record = (step: Stroke | PlaceStep | GroupStep) => { strokes.current = [...strokes.current.slice(-(HISTORY - 1)), step]; };
  // Where the Select tool is dragging the picked place: moved there on release, drawn there till then.
  const [dragTo, setDragTo] = useState<Hex | null>(null);
  // A press on what's already picked keeps it, to drag; let go without dragging, the next thing on that hex is picked.
  const nextPick = useRef<Pick<WorldHand, 'group' | 'selected'> | null>(null);
  const placed = map && hand.selected && isWorldMapPoint(map, hand.selected) ? map.locations[hand.selected] : undefined;
  const groupAt = hand.group ? map?.groupHexes[hand.group] : undefined;
  /** A group to a hex: into the town when a settlement stands there (chunk 4b). Ctrl+Z moves it back. */
  const moveGroup = (track: GroupColor, hex: Hex) => {
    const wasIn = map?.towns?.[track], wasAt = map?.groupHexes[track];
    if (wasIn) record({ track, to: { place: wasIn } });
    else if (wasAt) record({ track, to: { hex: wasAt } });
    const town = Object.entries(map?.locations ?? {}).find(([, l]) => l.kind === 'settlement' && hexKey(l.hex) === hexKey(hex))?.[0];
    send('gm:party:move', { track, to: town ? { place: town } : { hex } });
  };

  /** Notes what `hexes` hold before the brush touches them: a press starts a stroke, a sweep adds to it. A hex already
   * in the stroke keeps its first reading.
   * shortcut: read from the last map the server sent, so a hex re-brushed before its first change comes back can read
   * stale; fine at hand speed, track pending edits if undo ever restores the wrong terrain. */
  const remember = (hexes: Hex[], dragged: boolean, kind: StrokeKind) => {
    const last = strokes.current[strokes.current.length - 1];
    if (!dragged || !last || !('before' in last)) record({ kind, before: new Map() });
    const { before } = strokes.current[strokes.current.length - 1] as Stroke;
    for (const hex of hexes) {
      const key = hexKey(hex);
      if (!before.has(key)) before.set(key, { hex, terrain: map?.painted?.[key], road: !!map?.roads.includes(key), faction: map?.factions?.[key] });
    }
  };
  /** Ctrl+Z: the last brush stroke, place move, place taken off the map or group move undone. Pins aren't in it. */
  const undo = () => {
    const stroke = strokes.current.pop();
    if (stroke && 'track' in stroke) send('gm:party:move', { track: stroke.track, to: stroke.to });
    else if (stroke) send('gm:world:edit', { ops: 'ops' in stroke ? stroke.ops : undoOps(stroke) });
  };

  /** `dragged`: a sweep with the button held. Only the brush tools (paint, erase, roads) follow it; a pin or a party
   * goes where the press was. */
  const onHex = (hex: Hex, dragged = false) => {
    if (hand.tool === 'select') {
      if (dragged) { if (placed || groupAt) setDragTo(hex); return; }
      // What's on the hex, top first: the groups' markers, the settlement, its points of interest. A click on what's
      // picked picks the next, so a group standing in a town doesn't hide the town.
      const at = (h: Hex) => hexKey(h) === hexKey(hex);
      const places = Object.entries(map?.locations ?? {}).filter(([slug, l]) => at(l.hex) && isWorldMapPoint(map!, slug));
      const here = [
        ...(Object.entries(map?.groupHexes ?? {}) as [GroupColor, Hex | undefined][]).filter(([, h]) => h && at(h)).map(([track]) => ({ group: track, selected: '' })),
        ...[...places.filter(([, l]) => l.kind === 'settlement'), ...places.filter(([, l]) => l.kind !== 'settlement')].map(([slug]) => ({ group: '' as const, selected: slug })),
      ];
      const now = here.findIndex(p => p.group === hand.group && p.selected === hand.selected);
      nextPick.current = now >= 0 ? here[(now + 1) % here.length]! : null;
      if (now < 0) set(here[0] ?? { group: '', selected: '' });
      setDragTo(null);
      return;
    }
    if (dragged && (hand.tool === 'settlement' || hand.tool === 'poi' || hand.tool === 'party')) return;
    switch (hand.tool) {
      case 'paint': case 'erase': {
        const hexes = around(hex, hand.brush);
        remember(hexes, dragged, 'terrain');
        return edit(hand.tool === 'paint' ? { op: 'paint', hexes, terrain: hand.terrain } : { op: 'erase', hexes });
      }
      case 'road': case 'unroad':
        remember([hex], dragged, 'roads');
        return edit({ op: 'road', hexes: [hex], on: hand.tool === 'road' });
      case 'faction': case 'unfaction': {
        if (hand.tool === 'faction' && !hand.faction) return;
        const hexes = around(hex, hand.brush);
        remember(hexes, dragged, 'faction');
        return edit({ op: 'faction', hexes, faction: hand.tool === 'faction' ? hand.faction : null });
      }
      case 'settlement': case 'poi': {
        const slug = hand.tool === 'settlement' ? hand.settlement : hand.poi;
        if (!slug) return;
        // A settlement's "party knows of it" is chosen in the Settlements tab; the server reads it there.
        return edit(hand.tool === 'settlement' ? { op: 'pin', slug, hex, kind: 'settlement' } : { op: 'pin', slug, hex, kind: 'site', revealed: hand.revealed });
      }
      case 'party':
        return moveGroup(hand.track, hex);
    }
  };
  /** The window's World Map / Factions switch: each layer has its own tools, so the hand picks up the layer's first. */
  const setLayer = (layer: WorldLayer) => set({ layer, tool: layer === 'faction' ? 'faction' : 'paint' });
  /** The button let go: a dragged place or group goes where it was dropped (the server says no to the sea). */
  const onRelease = () => {
    const next = nextPick.current;
    nextPick.current = null;
    if (!dragTo) { if (next) set(next); return; }
    setDragTo(null);
    if (hand.group) { if (groupAt && hexKey(dragTo) !== hexKey(groupAt)) moveGroup(hand.group, dragTo); return; }
    if (!placed || hexKey(dragTo) === hexKey(placed.hex)) return;
    const pin = (hex: Hex) => ({ op: 'pin', slug: hand.selected, hex, kind: placed.kind, ...(placed.parent ? { parent: placed.parent } : {}) });
    record({ ops: [pin(placed.hex)] });
    edit(pin(dragTo));
  };
  /** Takes a place off the map; Ctrl+Z puts it back as it was (the server keeps it, api worldMapEdit.ts repin). */
  const unpin = (slug: string) => {
    record({ ops: [{ op: 'repin', slug }] });
    edit({ op: 'unpin', slug });
    if (hand.selected === slug) set({ selected: '' });
  };
  /** "Leaves town": the group back out on the town's hex; Ctrl+Z puts it back inside. */
  const leaveTown = (track: GroupColor) => {
    const town = map?.towns?.[track];
    if (town) record({ track, to: { place: town } });
    send('gm:party:move', { track, to: { out: true } });
  };
  /** The hex to mark on the map: where the picked place or group is being dragged, else where it stands. */
  const picked = hand.tool === 'select' ? dragTo ?? groupAt ?? placed?.hex ?? null : null;
  return { hand, set, setLayer, onHex, onRelease, unpin, leaveTown, picked, undo };
}
export type WorldMapEditorState = ReturnType<typeof useWorldMapEditor>;
