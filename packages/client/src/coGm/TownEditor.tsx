import { useEffect, useState } from 'react';
import { POI_MARKS, TOWN_LINES, type GmPlaceForm, type GmWorldEntity, type GmWorldListing, type PoiMark, type TownMap, type TownOp, type WorldMapState } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Input } from '../components/Input/Input.tsx';
import { Select } from '../components/Select/Select.tsx';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch, gmPost } from './gmFetch.ts';
import { useHeld } from './useHeld.ts';
import { finishLine, type TownHand, type TownTool } from './townPress.ts';
import SettlementPicker from './SettlementPicker.tsx';

interface Props {
  campaignId: string;
  platform: Platform;
  /** The whole world map (gm:world): its towns, and which group is in each. */
  map: WorldMapState | null;
  /** The town open in the editor (gm:town), null before one is picked. */
  town: { slug: string; town: TownMap } | null;
  hand: TownHand;
  setHand: (patch: Partial<TownHand>) => void;
  /** World Building is on (or the VDM tagged in): the AI may write places. */
  aiOn: boolean;
  send: (event: 'gm:town:edit' | 'gm:town:undo' | 'gm:town:resident', payload: unknown) => void;
  onPick: (slug: string) => void;
  /** A settlement saved: the folder tree fetches again. */
  onSaved?: () => void;
}

/** Each tool as a square icon; its name is its tooltip and accessible name. */
const TOOLS: { tool: TownTool; label: string; icon: string }[] = [
  { tool: 'select', label: 'Select', icon: '↖' }, { tool: 'building', label: 'Building', icon: '⌂' }, { tool: 'street', label: 'Street', icon: '═' },
  { tool: 'lane', label: 'Lane', icon: '┈' }, { tool: 'wall', label: 'Wall', icon: '▥' }, { tool: 'water', label: 'Water', icon: '≈' },
  { tool: 'gate', label: 'Gate', icon: '⊓' }, { tool: 'poi', label: 'Point of Interest', icon: '◉' }, { tool: 'erase', label: 'Erase', icon: '⌫' },
];
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const isLine = (t: TownTool) => (TOWN_LINES as readonly string[]).includes(t);
interface Premise { exterior: string }

/**
 * The town editor (docs/CO-GM.md, chunk 4b), beside the town map: which town, the tool in hand (the map takes the
 * clicks and drags), and the picked building — the place in it, or a premise rolled on the establishment tables for it,
 * accepted or rolled again. The AI, with World Building on, writes places for the town to put in its buildings.
 */
export default function TownEditor({ campaignId, platform, map, town, hand, setHand, aiOn, send, onPick, onSaved }: Props) {
  const [places, setPlaces] = useState<GmWorldListing[]>([]);
  const [people, setPeople] = useState<GmWorldListing[]>([]);
  const [adding, setAdding] = useState('');
  const [premise, setPremise] = useState<{ n: number; shown: Premise } | null>(null);
  // Places the AI wrote, not saved yet: held on this device per town (useHeld).
  const [drafts, setDrafts] = useHeld<GmPlaceForm[]>(campaignId, `town:drafts:${town?.slug ?? ''}`, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refreshPlaces = () => gmFetch<GmWorldListing[]>(campaignId, 'world/location', platform).then(setPlaces, () => {});
  // Read again whenever the town comes back changed: an accepted premise is a new place.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void refreshPlaces(); }, [campaignId, platform, town?.slug, town?.town.rev]);
  // The game's people, read again on every gm:town (a placing always sends one back, changed or not).
  useEffect(() => { void gmFetch<GmWorldListing[]>(campaignId, 'world/npc', platform).then(setPeople, () => {}); }, [campaignId, platform, town]);
  // A premise belongs to the building it was rolled for.
  useEffect(() => setPremise(null), [hand.selected, town?.slug]);

  const edit = (ops: TownOp[]) => { if (town && ops.length) send('gm:town:edit', { slug: town.slug, ops }); };
  const stood = town?.town.npcs?.find(n => n.slug === hand.npc);
  const picked = town && hand.selected !== null ? town.town.buildings[hand.selected] : undefined;
  // Ctrl+Z (Cmd+Z) undoes the town's last edit; Delete (or Backspace) knocks down the picked building, or takes the
  // picked person's token off. Not while typing.
  useEffect(() => {
    if (!town) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        send('gm:town:undo', { slug: town.slug });
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && stood) {
        e.preventDefault();
        send('gm:town:edit', { slug: town.slug, ops: [{ op: 'unnpc', npc: stood.slug }] });
        setHand({ npc: null });
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && hand.selected !== null) {
        e.preventDefault();
        send('gm:town:edit', { slug: town.slug, ops: [{ op: 'unbuild', at: hand.selected }] });
        setHand({ selected: null });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [town, hand.selected, stood, send, setHand]);
  const run = async (job: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await job(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  };
  const roll = (n: number) => run(async () => {
    const shown = await gmPost<Premise>(campaignId, `town/${town!.slug}/premise`, { building: hand.selected, n }, platform);
    setPremise({ n, shown });
  });
  const writePlaces = () => run(async () => {
    const host = await gmFetch<GmWorldEntity>(campaignId, `world/location/${town!.slug}`, platform);
    const { forms } = await gmPost<{ forms: GmPlaceForm[] }>(campaignId, 'world/ai', { kind: 'location', part: 'places', slug: town!.slug, form: host.form }, platform);
    setDrafts(forms);
  });
  const savePlaces = () => run(async () => {
    for (const form of drafts) await gmPost(campaignId, 'world/location', { form }, platform);
    setDrafts([]);
    await refreshPlaces();
  });

  return (
    <section className="gm-panel gm-side-whole gm-world-map" aria-label="Settlement editor">
      <h2 className="gm-panel-title">Settlement</h2>
      {error && <p className="gm-refusal" role="alert">{error}</p>}
      <SettlementPicker campaignId={campaignId} platform={platform} map={map} open={town?.slug ?? ''} onPick={onPick} onSaved={onSaved} />

      {town && (
        <>
          <div className="gm-icon-tools" role="toolbar" aria-label="Tool">
            {TOOLS.map(t => (
              <Tooltip as={Button} key={t.tool} text={t.label} aria-label={t.label} size="sm" variant={hand.tool === t.tool ? 'fill' : 'outline'} className="gm-icon-tool"
                aria-pressed={hand.tool === t.tool} onClick={() => setHand({ tool: t.tool, draft: [] })}><span aria-hidden="true">{t.icon}</span></Tooltip>
            ))}
          </div>
          {isLine(hand.tool) && (
            <div className="gm-row">
              <p className="gm-hint">{`Click to add points (${hand.draft.length} so far); click a point again to finish.`}</p>
              <Button size="sm" disabled={!finishLine(hand).ops.length} onClick={() => { const f = finishLine(hand); edit(f.ops); setHand(f.patch); }}>Finish Line</Button>
              <Button size="sm" variant="ghost" disabled={!hand.draft.length} onClick={() => setHand({ draft: [] })}>Cancel Line</Button>
            </div>
          )}
          {hand.tool === 'gate' && <Input label="Road leads to" placeholder="Faces out from the centre" maxLength={60} value={hand.toward} onChange={e => setHand({ toward: e.target.value })} />}
          {hand.tool === 'poi' && (
            <Select label="Mark" value={hand.mark} onChange={e => setHand({ mark: e.target.value as PoiMark })}>
              {POI_MARKS.map(m => <option key={m} value={m}>{title(m)}</option>)}
            </Select>
          )}
          {hand.tool === 'select' && !picked && !stood && <p className="gm-hint">Click a building to pick it; drag it to move it, its corners to resize, the dot to turn it. Delete knocks it down; Ctrl+Z undoes any change. Drag a person here from Folders to stand them in the street, or onto a building to put them in it.</p>}
          {hand.tool === 'building' && <p className="gm-hint">Drag out a building, or click for a house-sized one.</p>}

          {stood && (
            <section className="gm-panel" aria-label="Picked person">
              <h3 className="gm-panel-title">{people.find(p => p.slug === stood.slug)?.name ?? stood.slug}</h3>
              <label className="gm-row">
                <input type="checkbox" aria-label="Hidden" checked={!!stood.hidden} onChange={e => edit([{ op: 'npc:hide', npc: stood.slug, hidden: e.target.checked }])} /> Hidden
              </label>
              <p className="gm-hint">Players see “Someone” until one of them knows this person.</p>
              <Button size="sm" variant="outline" color="danger" onClick={() => { edit([{ op: 'unnpc', npc: stood.slug }]); setHand({ npc: null }); }}>Remove</Button>
            </section>
          )}
          {picked && hand.selected !== null && (
            <div className="gm-panel" aria-label="Picked building">
              <Select label="Place in it" value={picked.place ?? ''} onChange={e => edit([{ op: 'assign', at: hand.selected!, place: e.target.value || null }])}>
                <option value="">Nobody's place yet</option>
                {places.filter(p => p.slug !== town?.slug).map(p => <option key={p.slug} value={p.slug}>{p.name}</option>)}
              </Select>
              <div className="gm-row">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void roll(premise ? premise.n + 1 : 0)}>{premise ? 'Roll Again' : 'Roll Premise'}</Button>
                {premise && <Button size="sm" disabled={busy} onClick={() => { edit([{ op: 'premise', at: hand.selected!, n: premise.n }]); setPremise(null); }}>Accept</Button>}
              </div>
              {premise && <p className="gm-hint">{premise.shown.exterior}</p>}
              {/* Its people (Max, 2026-12-11): placing one here is their Found at; a plain house becomes a place for it. */}
              <section className="gm-town-people" aria-label="People here">
                <h3 className="gm-panel-title">People here</h3>
                {(() => {
                  const here = picked.place ? people.filter(p => p.foundAt === picked.place) : [];
                  const resident = (npc: string, isHere: boolean) => send('gm:town:resident', { slug: town!.slug, at: hand.selected, npc, here: isHere });
                  return (
                    <>
                      {here.length ? (
                        <ul className="gm-world-list">
                          {here.map(p => (
                            <li key={p.slug} className="gm-row">
                              <span className="gm-pick-name">{p.role ? `${p.name}, ${p.role}` : p.name}</span>
                              <Button size="sm" variant="ghost" aria-label={`Take ${p.name} out`} onClick={() => resident(p.slug, false)}>✕</Button>
                            </li>
                          ))}
                        </ul>
                      ) : <p className="gm-hint">No one here yet.</p>}
                      <div className="gm-row">
                        <Select label="Add a person" value={adding} onChange={e => setAdding(e.target.value)}>
                          <option value="">Pick someone</option>
                          {people.filter(p => !here.includes(p)).map(p => (
                            <option key={p.slug} value={p.slug}>{p.foundAt ? `${p.name} (moves here)` : p.name}</option>
                          ))}
                        </Select>
                        <Button size="sm" disabled={!adding} onClick={() => { resident(adding, true); setAdding(''); }}>Add</Button>
                      </div>
                    </>
                  );
                })()}
              </section>
            </div>
          )}

          <Button size="sm" variant="outline" color="danger" onClick={() => edit([{ op: 'clear' }])}>Clear Town</Button>
          {aiOn && (
            <div className="gm-row">
              <Button size="sm" variant="outline" color="secondary" disabled={busy} onClick={() => void writePlaces()}>AI: Write Places</Button>
              {busy && <p className="gm-hint">Working…</p>}
            </div>
          )}
          {drafts.length > 0 && (
            <>
              <ul className="gm-world-list">{drafts.map(d => <li key={d.name}>{d.name}</li>)}</ul>
              <div className="gm-row">
                <Button size="sm" disabled={busy} onClick={() => void savePlaces()}>Save Places</Button>
                <Button size="sm" variant="ghost" onClick={() => setDrafts([])}>Discard</Button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
