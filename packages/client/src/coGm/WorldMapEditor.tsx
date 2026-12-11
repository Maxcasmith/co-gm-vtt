import { useEffect, useState } from 'react';
import { DEFAULT_CLIMATE, LAND_TERRAINS, isWorldMapPoint, pointsOfInterest, type GmSettlement, type GmWorldListing, type GroupColor, type PaintTerrain, type WorldMapState } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch } from './gmFetch.ts';
import type { WorldMapEditorState, WorldTool } from './useWorldMapEditor.ts';
import WorldMapAi from './WorldMapAi.tsx';
import NewPoi from './NewPoi.tsx';
import { factionColour } from './drawFactions.ts';

interface Props {
  campaignId: string;
  platform: Platform;
  /** The whole map (gm:world), null before the first edit. */
  map: WorldMapState | null;
  editor: WorldMapEditorState;
  /** World Building is on (or the VDM tagged in): the AI may write places. */
  aiOn: boolean;
  /** The party's groups. */
  tracks: GroupColor[];
  /** The GM's scenes: one can wait at a place (chunk 4c). */
  scenes: { id: string; name: string }[];
  /** The GM's factions (NPCs and Factions tab): what the Factions layer's brush paints. */
  factions: { slug: string; name: string; colour?: string | undefined }[];
  /** A point of interest written (by hand or the AI): the folder tree fetches again. */
  onPlacesSaved?: () => void;
  send: (event: 'gm:world:edit' | 'gm:party:move' | 'gm:scene:link', payload: unknown) => void;
}

const TOOLS: { tool: WorldTool; label: string; icon: string }[] = [
  { tool: 'select', label: 'Select', icon: '↖' }, { tool: 'paint', label: 'Paint', icon: '▦' }, { tool: 'erase', label: 'Erase', icon: '⌫' }, { tool: 'road', label: 'Road', icon: '═' },
  { tool: 'unroad', label: 'Remove Road', icon: '╳' }, { tool: 'settlement', label: 'Settlements', icon: '⌂' }, { tool: 'poi', label: 'Points of Interest', icon: '◉' },
  { tool: 'party', label: 'Party', icon: '⚑' },
];
const FACTION_TOOLS: typeof TOOLS = [{ tool: 'faction', label: 'Paint Faction', icon: '▦' }, { tool: 'unfaction', label: 'Erase Faction', icon: '⌫' }];

const PAINTS: PaintTerrain[] = [...LAND_TERRAINS, 'beach', 'water'];
const BRUSHES = [{ reach: 0, label: '1 hex' }, { reach: 1, label: '7 hexes' }, { reach: 2, label: '19 hexes' }];
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The world map editor (docs/CO-GM.md, chunk 4a), beside the map: the tool in hand (a click on a hex uses it), the
 * places on the map, where each group is, the travel event a group has met, the temperature range, seeded land.
 */
export default function WorldMapEditor({ campaignId, platform, map, editor, aiOn, tracks, scenes, factions, onPlacesSaved, send }: Props) {
  const { hand, set } = editor;
  const [places, setPlaces] = useState<GmWorldListing[]>([]);
  const [settlements, setSettlements] = useState<GmSettlement[]>([]);
  const climate = map?.climate ?? DEFAULT_CLIMATE;
  const [cold, setCold] = useState(String(climate.coldC));
  const [hot, setHot] = useState(String(climate.hotC));
  const refreshPlaces = () => Promise.all([
    gmFetch<GmWorldListing[]>(campaignId, 'world/location', platform).then(setPlaces, () => {}),
    gmFetch<GmSettlement[]>(campaignId, 'settlements', platform).then(setSettlements, () => {}),
  ]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void refreshPlaces(); }, [campaignId, platform]);

  const edit = (op: unknown) => send('gm:world:edit', { ops: [op] });
  // The place in hand, once it's on the map: what happens on entering it (its scene) and lifting it off are set here.
  const inHand = hand.tool === 'settlement' ? hand.settlement : hand.tool === 'poi' ? hand.poi : hand.tool === 'select' ? hand.selected : '';
  const pinned = inHand && map && map.locations[inHand] && isWorldMapPoint(map, inHand) ? map.locations[inHand] : null;
  const tools = hand.layer === 'faction' ? FACTION_TOOLS : TOOLS;
  // Delete (or Backspace) takes the place the Select tool picked off the map. Not while typing.
  useEffect(() => {
    if (hand.tool !== 'select' || !pinned) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      e.preventDefault();
      editor.unpin(hand.selected);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hand.tool, hand.selected, pinned, editor]);
  // Points of interest: places that aren't settlements (Settlements tab) and aren't inside one.
  const pois = pointsOfInterest(map, places, settlements);
  const events = tracks.flatMap(t => { const e = map?.events?.[t]; return e ? [{ t, e }] : []; });

  return (
    <section className="gm-panel gm-side-whole gm-world-map" aria-label="World Map">
      <h2 className="gm-panel-title">World Map</h2>
      {!map && <p className="gm-hint">Paint a hex to start a blank map, or seed land.</p>}
      {events.map(({ t, e }) => (
        <p key={t} className="gm-world-event" role="status">{`${title(t)} met ${e.actor}: ${e.motive}${e.outcome ? ` (${e.outcome})` : ''}`}</p>
      ))}

      <div className="gm-icon-tools" role="toolbar" aria-label="Tool">
        {tools.map(t => (
          <Tooltip as={Button} key={t.tool} text={t.label} aria-label={t.label} size="sm" variant={hand.tool === t.tool ? 'fill' : 'outline'} className="gm-icon-tool"
            aria-pressed={hand.tool === t.tool} onClick={() => set({ tool: t.tool })}><span aria-hidden="true">{t.icon}</span></Tooltip>
        ))}
      </div>
      {hand.tool === 'faction' && factions.length > 0 && (
        <div className="gm-faction-picks" role="group" aria-label="Faction">
          {factions.map(f => (
            <Button key={f.slug} size="sm" variant={hand.faction === f.slug ? 'fill' : 'ghost'} className="gm-faction-pick" aria-pressed={hand.faction === f.slug} onClick={() => set({ faction: f.slug })}>
              {/* An SVG fill, not a style: the colour is the faction's own, as the map draws it. */}
              <svg className="gm-faction-swatch" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="6" fill={factionColour(f.slug, f.colour)} /></svg>
              {f.name}
            </Button>
          ))}
        </div>
      )}
      {(hand.tool === 'faction' || hand.tool === 'unfaction') && (
        <div className="gm-row">
          <Select label="Brush" value={hand.brush} onChange={e => set({ brush: Number(e.target.value) })}>
            {BRUSHES.map(b => <option key={b.reach} value={b.reach}>{b.label}</option>)}
          </Select>
        </div>
      )}
      {hand.tool === 'faction' && !factions.length && <p className="gm-hint">Make a faction in the NPCs and Factions tab first.</p>}
      {(hand.tool === 'paint' || hand.tool === 'erase') && (
        <div className="gm-row">
          {hand.tool === 'paint' && (
            <Select label="Terrain" value={hand.terrain} onChange={e => set({ terrain: e.target.value as PaintTerrain })}>
              {PAINTS.map(p => <option key={p} value={p}>{title(p)}</option>)}
            </Select>
          )}
          <Select label="Brush" value={hand.brush} onChange={e => set({ brush: Number(e.target.value) })}>
            {BRUSHES.map(b => <option key={b.reach} value={b.reach}>{b.label}</option>)}
          </Select>
        </div>
      )}
      {(hand.tool === 'settlement' || hand.tool === 'poi') && (
        <div className="gm-row">
          {hand.tool === 'settlement' ? (
            <Select label="Settlement" value={hand.settlement} onChange={e => set({ settlement: e.target.value })}>
              <option value="">Pick a settlement</option>
              {settlements.map(p => <option key={p.slug} value={p.slug}>{p.pinned ? `${p.name} (on the map)` : p.name}</option>)}
            </Select>
          ) : (
            <Select label="Point of interest" value={hand.poi} onChange={e => set({ poi: e.target.value })}>
              <option value="">Pick a point of interest</option>
              {pois.map(p => <option key={p.slug} value={p.slug}>{p.name}</option>)}
            </Select>
          )}
          {hand.tool === 'poi' && <label className="gm-row"><input type="checkbox" checked={hand.revealed} onChange={e => set({ revealed: e.target.checked })} />Players can see it</label>}
        </div>
      )}
      {hand.tool === 'select' && !pinned && !hand.group && <p className="gm-hint">Click a settlement, point of interest or group to pick it; drag it to move it; click again for what's under it. Delete takes a place off the map.</p>}
      {hand.tool === 'select' && hand.group && <p className="gm-pick-name">{`${title(hand.group)} group`}</p>}
      {pinned && (
        <div className="gm-row">
          {hand.tool === 'select' && <span className="gm-pick-name">{pinned.name}</span>}
          <select className="modal-input" aria-label={`Scene at ${pinned.name}`} value={pinned.scene ?? ''} onChange={e => send('gm:scene:link', { place: inHand, sceneId: e.target.value || null })}>
            <option value="">No scene</option>
            {scenes.map(sc => <option key={sc.id} value={sc.id}>{sc.name}</option>)}
          </select>
          <Button size="sm" variant="ghost" color="danger" aria-label={`Take ${pinned.name} off the map`} onClick={() => editor.unpin(inHand)}>✕</Button>
        </div>
      )}
      {hand.tool === 'poi' && <NewPoi campaignId={campaignId} platform={platform} onSaved={slug => { void refreshPlaces(); onPlacesSaved?.(); set({ poi: slug }); }} />}
      {hand.tool === 'party' && (
        <Select label="Group" value={hand.track} onChange={e => set({ track: e.target.value as GroupColor })}>
          {tracks.map(t => <option key={t} value={t}>{title(t)}</option>)}
        </Select>
      )}
      {hand.tool === 'settlement' && !settlements.length && <p className="gm-hint">Make a settlement in the Settlements tab first.</p>}

      {tracks.filter(t => map?.towns?.[t]).map(t => (
        <Button key={t} size="sm" variant="outline" onClick={() => editor.leaveTown(t)}>{`${title(t)} leaves town`}</Button>
      ))}

      <div className="gm-row">
        <Input label="Coldest (°C)" type="number" value={cold} onChange={e => setCold(e.target.value)} />
        <Input label="Warmest (°C)" type="number" value={hot} onChange={e => setHot(e.target.value)} />
        <Button size="sm" onClick={() => edit({ op: 'climate', climate: { coldC: Number(cold), hotC: Number(hot) } })}>Set Temperature</Button>
      </div>
      <div className="gm-row">
        <Button size="sm" variant="outline" onClick={() => edit({ op: 'seed' })}>Seed Land</Button>
        <Button size="sm" variant="outline" color="danger" onClick={() => edit({ op: 'clear' })}>Clear Map</Button>
      </div>
      {aiOn && <WorldMapAi campaignId={campaignId} platform={platform} map={map} send={send} onSaved={() => { void refreshPlaces(); onPlacesSaved?.(); }} onPlace={slug => set({ tool: 'poi', poi: slug })} />}
    </section>
  );
}
