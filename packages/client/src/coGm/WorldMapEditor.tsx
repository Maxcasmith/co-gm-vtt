import { useEffect, useState } from 'react';
import { DEFAULT_CLIMATE, LAND_TERRAINS, isWorldMapPoint, type GmSettlement, type GmWorldListing, type GroupColor, type PaintTerrain, type WorldMapState } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch } from './gmFetch.ts';
import type { WorldMapEditorState, WorldTool } from './useWorldMapEditor.ts';
import WorldMapAi from './WorldMapAi.tsx';
import NewPoi from './NewPoi.tsx';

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
  send: (event: 'gm:world:edit' | 'gm:party:move' | 'gm:scene:link', payload: unknown) => void;
}

const TOOLS: { tool: WorldTool; label: string; icon: string }[] = [
  { tool: 'paint', label: 'Paint', icon: '▦' }, { tool: 'erase', label: 'Erase', icon: '⌫' }, { tool: 'road', label: 'Road', icon: '═' },
  { tool: 'unroad', label: 'Remove Road', icon: '╳' }, { tool: 'settlement', label: 'Settlements', icon: '⌂' }, { tool: 'poi', label: 'Points of Interest', icon: '◉' },
  { tool: 'party', label: 'Party', icon: '⚑' },
];
const KIND_LABEL: Record<string, string> = { settlement: 'Settlement', site: 'Point of Interest' };

/** A place that belongs to a settlement's town map, not the world map: pinned inside one, or (not pinned yet) written
 * as inside one, or inside such a place. */
function inSettlement(map: WorldMapState | null, places: GmWorldListing[], slug: string, seen = new Set<string>()): boolean {
  if (seen.has(slug)) return false;
  seen.add(slug);
  const pinned = map?.locations[slug];
  if (pinned) return pinned.kind !== 'region' && !isWorldMapPoint(map!, slug);
  const parent = places.find(p => p.slug === slug)?.in;
  if (!parent) return false;
  return map?.locations[parent]?.kind === 'settlement' || inSettlement(map, places, parent, seen);
}
const PAINTS: PaintTerrain[] = [...LAND_TERRAINS, 'beach', 'water'];
const BRUSHES = [{ reach: 0, label: '1 hex' }, { reach: 1, label: '7 hexes' }, { reach: 2, label: '19 hexes' }];
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The world map editor (docs/CO-GM.md, chunk 4a), beside the map: the tool in hand (a click on a hex uses it), the
 * places on the map, where each group is, the travel event a group has met, the temperature range, seeded land.
 */
export default function WorldMapEditor({ campaignId, platform, map, editor, aiOn, tracks, scenes, send }: Props) {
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
  // Settlements and points of interest only: what's inside a settlement is its town map's (Town tab).
  const pinned = Object.entries(map?.locations ?? {}).filter(([slug]) => map && isWorldMapPoint(map, slug));
  // Points of interest: places that aren't settlements (Settlements tab) and aren't inside one.
  const pois = places.filter(p => !settlements.some(s => s.slug === p.slug) && !inSettlement(map, places, p.slug));
  const events = tracks.flatMap(t => { const e = map?.events?.[t]; return e ? [{ t, e }] : []; });

  return (
    <section className="gm-panel gm-side-whole gm-world-map" aria-label="World Map">
      <h2 className="gm-panel-title">World Map</h2>
      {!map && <p className="gm-hint">Paint a hex to start a blank map, or seed land.</p>}
      {events.map(({ t, e }) => (
        <p key={t} className="gm-world-event" role="status">{`${title(t)} met ${e.actor}: ${e.motive}${e.outcome ? ` (${e.outcome})` : ''}`}</p>
      ))}

      <div className="gm-icon-tools" role="toolbar" aria-label="Tool">
        {TOOLS.map(t => (
          <Tooltip as={Button} key={t.tool} text={t.label} aria-label={t.label} size="sm" variant={hand.tool === t.tool ? 'fill' : 'outline'} className="gm-icon-tool"
            aria-pressed={hand.tool === t.tool} onClick={() => set({ tool: t.tool })}><span aria-hidden="true">{t.icon}</span></Tooltip>
        ))}
      </div>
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
      {hand.tool === 'poi' && <NewPoi campaignId={campaignId} platform={platform} onSaved={slug => { void refreshPlaces(); set({ poi: slug }); }} />}
      {hand.tool === 'party' && (
        <Select label="Group" value={hand.track} onChange={e => set({ track: e.target.value as GroupColor })}>
          {tracks.map(t => <option key={t} value={t}>{title(t)}</option>)}
        </Select>
      )}
      {hand.tool === 'settlement' && !settlements.length && <p className="gm-hint">Make a settlement in the Settlements tab first.</p>}
      <p className="gm-hint">Click a hex on the map to use the tool.</p>

      {pinned.length > 0 && (
        <ul className="gm-world-list" aria-label="On the map">
          {pinned.map(([slug, l]) => (
            <li key={slug} className="gm-row">
              <span className="gm-pick-name">{`${l.name} (${KIND_LABEL[l.kind]})`}</span>
              <select className="modal-input" aria-label={`Scene at ${l.name}`} value={l.scene ?? ''} onChange={e => send('gm:scene:link', { place: slug, sceneId: e.target.value || null })}>
                <option value="">No scene</option>
                {scenes.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <Button size="sm" variant="ghost" color="danger" aria-label={`Take ${l.name} off the map`} onClick={() => edit({ op: 'unpin', slug })}>✕</Button>
            </li>
          ))}
        </ul>
      )}
      {tracks.filter(t => map?.towns?.[t]).map(t => (
        <Button key={t} size="sm" variant="outline" onClick={() => send('gm:party:move', { track: t, to: { out: true } })}>{`${title(t)} leaves town`}</Button>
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
      {aiOn && <WorldMapAi campaignId={campaignId} platform={platform} map={map} send={send} onSaved={() => void refreshPlaces()} onPlace={slug => set({ tool: 'poi', poi: slug })} />}
    </section>
  );
}
