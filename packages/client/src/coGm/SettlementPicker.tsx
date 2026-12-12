import { useCallback, useEffect, useState } from 'react';
import { blankWorldForm, type GmPlaceForm, type GmSettlement, type GmWorldListing, type GroupColor, type WorldMapState } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch } from './gmFetch.ts';
import { saveSettlement } from './settlementSave.ts';
import { useHeld } from './useHeld.ts';
import WorldForm from './WorldForm.tsx';

interface Props {
  campaignId: string;
  platform: Platform;
  /** Which group is in each town. */
  map: WorldMapState | null;
  /** The settlement open, '' before one is picked. */
  open: string;
  onPick: (slug: string) => void;
  /** A settlement saved (new or changed): the folder tree fetches again. */
  onSaved?: () => void;
}

/** The form open: a new settlement ('' slug) or the open one's details, and whether the party knows of it. */
type Draft = { slug: string; form: GmPlaceForm; visible: boolean };
/** Asked elsewhere or not at all: its DM notes have their own pane (SettlementNotes), and a settlement sits inside nothing. */
const HIDDEN = ['in', 'dmNotes'];

/**
 * Which settlement the Settlements tab edits (docs/CO-GM.md, Settlements), and its details: New Settlement writes a
 * place and its blank town map, off the world map until the GM pins it there (World Map → Settlements tool). Whether
 * the party knows of it from the start is chosen here, and goes on its pin.
 */
export default function SettlementPicker({ campaignId, platform, map, open, onPick, onSaved }: Props) {
  const [settlements, setSettlements] = useState<GmSettlement[]>([]);
  const [lists, setLists] = useState<{ places: GmWorldListing[]; people: GmWorldListing[]; factions: GmWorldListing[] }>({ places: [], people: [], factions: [] });
  // The details form, held on this device (useHeld) till saved or closed.
  const [draft, setDraft] = useHeld<Draft | null>(campaignId, 'town:details', null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => gmFetch<GmSettlement[]>(campaignId, 'settlements', platform).then(setSettlements, () => {}), [campaignId, platform]);
  // Again on each open: one made elsewhere (the Settlements window's start page) is listed.
  useEffect(() => { void refresh(); }, [refresh, open]);
  useEffect(() => {
    if (!draft) return;
    void Promise.all((['location', 'npc', 'faction'] as const).map(k => gmFetch<GmWorldListing[]>(campaignId, `world/${k}`, platform).catch(() => [])))
      .then(([places, people, factions]) => setLists({ places: places!, people: people!, factions: factions! }));
  }, [!!draft, campaignId, platform]); // eslint-disable-line react-hooks/exhaustive-deps
  // The details belong to the settlement they were opened for.
  // (Not before one's open: a reload holds the details before the settlement comes back.)
  useEffect(() => setDraft(d => (d && d.slug && open && d.slug !== open ? null : d)), [open, setDraft]);

  const run = async (job: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await job(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  };
  const details = () => run(async () => {
    const { form } = await gmFetch<{ form: GmPlaceForm }>(campaignId, `world/location/${open}`, platform);
    setDraft({ slug: open, form, visible: settlements.find(s => s.slug === open)?.visible ?? false });
  });
  const save = () => draft && run(async () => {
    const { form, visible } = draft;
    // Its DM notes are the notes pane's: kept as stored.
    const slug = await saveSettlement(campaignId, platform, draft.slug, f => ({ ...form, dmNotes: f.dmNotes, in: f.in }), visible);
    setDraft(null);
    await refresh();
    onSaved?.();
    onPick(slug);
  });
  const here = (slug: string) => Object.entries(map?.towns ?? {}).filter(([, s]) => s === slug).map(([t]) => t as GroupColor);
  const label = (s: GmSettlement) => {
    const groups = here(s.slug);
    const where = !s.pinned ? ' (not on the world map)' : groups.length ? ` (${groups.join(', ')} ${groups.length > 1 ? 'are' : 'is'} here)` : '';
    return `${s.name}${where}`;
  };

  const opened = settlements.find(s => s.slug === open);

  return (
    <>
      {error && <p className="gm-refusal" role="alert">{error}</p>}
      {/* Which to open is the folder tree's (GmTree). */}
      {opened ? <p className="gm-pick-name" role="status">{label(opened)}</p> : settlements.length > 0 && <p className="gm-hint">Pick a settlement in the folders above.</p>}
      <div className="gm-row">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setDraft({ slug: '', form: blankWorldForm('location') as GmPlaceForm, visible: false })}>New Settlement</Button>
        {open && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void details()}>Edit Details</Button>}
      </div>
      {!settlements.length && !draft && <p className="gm-hint">Start one with New Settlement, then pin it on the world map when you like.</p>}
      {draft && (
        <section className="gm-panel" aria-label={draft.slug ? 'Settlement details' : 'New settlement'}>
          <WorldForm kind="location" slug={draft.slug} form={draft.form} places={lists.places} people={lists.people} factions={lists.factions} hide={HIDDEN}
            onChange={form => setDraft(d => d && { ...d, form: form as GmPlaceForm })} />
          <label className="gm-row">
            <input type="checkbox" checked={draft.visible} onChange={e => setDraft(d => d && { ...d, visible: e.target.checked })} />
            The party knows of it from the start
          </label>
          <div className="gm-row">
            <Button size="sm" disabled={busy || !draft.form.name.trim()} onClick={() => void save()}>Save</Button>
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
          </div>
        </section>
      )}
    </>
  );
}
