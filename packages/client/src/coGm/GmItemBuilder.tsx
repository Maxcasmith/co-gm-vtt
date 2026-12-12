import { useCallback, useEffect, useState } from 'react';
import type { GmMagicItem, GmMagicItemEntry, ItemDesign, Spell } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { EMPTY_DESIGN, MagicItemBuilder } from '../crafting/MagicItemBuilder.tsx';
import GmItemPanel from './GmItemPanel.tsx';
import { API, gmFetch, gmPost } from './gmFetch.ts';
import { useHeld } from './useHeld.ts';

interface Props {
  campaignId: string;
  platform: Platform;
  /** The highest level in the party: what an item's rarity is weighed against. */
  partyLevel: number;
}

/** The GM's magic items (docs/CO-GM.md, chunk 3b), the GM seat's Magic Items tab: the game's library, and the players'
 * builder with the GM's side. */
export default function GmItemBuilder({ campaignId, platform, partyLevel }: Props) {
  const [library, setLibrary] = useState<GmMagicItemEntry[]>([]);
  // Held on this device (useHeld): the item open, edits and all, back after a tab switch or a reload.
  const [open, setOpen] = useHeld<{ id: string; design: ItemDesign } | null>(campaignId, 'item:open', null);
  const [spells, setSpells] = useState<Spell[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => gmFetch<GmMagicItemEntry[]>(campaignId, 'magic-items', platform).then(setLibrary, () => {}), [campaignId, platform]);
  useEffect(() => {
    void refresh();
    void fetch(`${API}/api/spells`).then(r => r.json()).then(setSpells, () => {});
  }, [refresh]);
  const run = async (job: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await job(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  };
  const save = () => open && run(async () => {
    const { id } = await gmPost<{ id: string }>(campaignId, 'magic-items', { ...(open.id ? { id: open.id } : {}), design: open.design }, platform);
    setOpen(o => o && { ...o, id });
    await refresh();
  });

  return (
    <section className="gm-panel gm-items" aria-label="Magic items">
      <div className="gm-row">
        <h2 className="gm-panel-title">Magic Items</h2>
        <Button size="sm" variant="outline" onClick={() => setOpen({ id: '', design: EMPTY_DESIGN })}>New Magic Item</Button>      </div>
      {error && <p className="gm-refusal" role="alert">{error}</p>}
      <ul className="gm-world-list">
        {library.map(e => (
          <li key={e.id} className="gm-row">
            <Button size="sm" variant="ghost" onClick={() => run(async () => { const got = await gmFetch<GmMagicItem>(campaignId, `magic-items/${e.id}`, platform); setOpen(got); })}>{e.name}</Button>
            <Button size="sm" variant="ghost" color="danger" aria-label={`Delete ${e.name}`}
              onClick={() => run(async () => { await gmPost(campaignId, `magic-items/${e.id}`, {}, platform, 'DELETE'); if (open?.id === e.id) setOpen(null); await refresh(); })}>✕</Button>
          </li>
        ))}
      </ul>
      {open && (
        <MagicItemBuilder design={open.design} setDesign={design => setOpen(o => o && { ...o, design })} spells={spells}
          side={<GmItemPanel design={open.design} partyLevel={partyLevel} busy={busy} onSave={save} />} />
      )}
    </section>
  );
}
