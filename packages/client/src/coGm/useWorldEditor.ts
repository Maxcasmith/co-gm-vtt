import { useCallback, useEffect, useState } from 'react';
import { blankWorldForm, type CodexReveals, type GmWorldAiPart, type GmWorldEntity, type GmWorldForm, type GmWorldKind, type GmWorldListing, type LoreSection } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch, gmPost } from './gmFetch.ts';

export type WorldTab = GmWorldKind | 'lore';
/** The entry open in the editor: a saved one has a slug, a new one '' until it's saved. */
export type OpenEntry = Omit<GmWorldEntity, 'slug'> & { slug: string };

/**
 * The world editors' state (docs/CO-GM.md, chunk 3): each kind's list, the entry open (a draft until Save), the lore,
 * who knows what (codex.json), and forms the AI wrote for a faction's people. The AI only ever fills the draft.
 */
export function useWorldEditor(campaignId: string, platform: Platform, onReveal: (key: string, players: string[]) => void, start: WorldTab = 'faction') {
  const [tab, setTab] = useState<WorldTab>(start);
  const [lists, setLists] = useState<Record<GmWorldKind, GmWorldListing[]>>({ npc: [], location: [], faction: [] });
  const [entry, setEntry] = useState<OpenEntry | null>(null);
  const [lore, setLore] = useState<Record<LoreSection, string> | null>(null);
  const [codex, setCodex] = useState<CodexReveals>({});
  const [members, setMembers] = useState<GmWorldForm[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback((kind: GmWorldKind) =>
    gmFetch<GmWorldListing[]>(campaignId, `world/${kind}`, platform).then(l => setLists(x => ({ ...x, [kind]: l })), () => {}), [campaignId, platform]);
  useEffect(() => {
    // Every list: an NPC's form picks a place, a place its parent, a faction its seat.
    for (const k of ['npc', 'location', 'faction'] as const) void refresh(k);
    void gmFetch<CodexReveals>(campaignId, 'codex', platform).then(setCodex, () => {});
  }, [campaignId, platform, refresh]);
  useEffect(() => {
    if (tab === 'lore' && !lore) void gmFetch<Record<LoreSection, string>>(campaignId, 'world/lore', platform).then(setLore, () => {});
  }, [tab, lore, campaignId, platform]);

  /** Runs one request, showing what it's doing and why it failed. */
  const run = async (what: string, job: () => Promise<void>) => {
    setBusy(what); setError(null);
    try { await job(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(null); }
  };
  const kind = tab === 'lore' ? null : tab;

  return {
    tab, lists, entry, lore, codex, members, busy, error,
    setTab: (t: WorldTab) => { setTab(t); setEntry(null); setMembers([]); setError(null); },
    newEntry: () => kind && (setEntry({ kind, slug: '', form: blankWorldForm(kind), notes: '' }), setMembers([])),
    open: (slug: string) => kind && run('open', async () => { setEntry(await gmFetch<GmWorldEntity>(campaignId, `world/${kind}/${slug}`, platform)); setMembers([]); }),
    edit: (form: GmWorldForm) => setEntry(e => e && { ...e, form }),
    setNotes: (notes: string) => setEntry(e => e && { ...e, notes }),
    save: () => entry && run('save', async () => {
      const { slug } = await gmPost<{ slug: string }>(campaignId, `world/${entry.kind}`, { ...(entry.slug ? { slug: entry.slug } : {}), form: entry.form, notes: entry.notes }, platform);
      setEntry(e => e && { ...e, slug });
      await Promise.all([refresh(entry.kind), entry.kind === 'npc' ? refresh('location') : null]);
    }),
    remove: (k: GmWorldKind, slug: string) => run('delete', async () => {
      await gmPost(campaignId, `world/${k}/${slug}`, {}, platform, 'DELETE');
      if (entry?.slug === slug) setEntry(null);
      await refresh(k);
    }),
    /** One AI helper: the whole entry or its empty fields go into the draft; a faction's people come back as forms. */
    ai: (part: GmWorldAiPart, idea: string) => entry && run('ai', async () => {
      const { forms } = await gmPost<{ forms: GmWorldForm[] }>(campaignId, 'world/ai', { kind: entry.kind, part, ...(idea.trim() ? { idea } : {}), ...(part === 'whole' ? {} : { form: entry.form }) }, platform);
      if (part === 'factionNpcs') setMembers(forms);
      // The AI writes the profile; a faction's chosen colour isn't part of it, so it stays.
      else if (forms[0]) setEntry(e => e && { ...e, form: { ...forms[0]!, ...('colour' in e.form && e.form.colour ? { colour: e.form.colour } : {}) } as GmWorldForm });
    }),
    saveMember: (form: GmWorldForm) => run('save', async () => {
      await gmPost(campaignId, 'world/npc', { form }, platform);
      setMembers(m => m.filter(x => x !== form));
      await refresh('npc');
    }),
    editLore: (section: LoreSection, text: string) => setLore(l => l && { ...l, [section]: text }),
    saveLore: (section: LoreSection) => lore && run('lore', async () => { await gmPost(campaignId, 'world/lore', { section, text: lore[section] }, platform, 'PUT'); }),
    /** Who knows `key` now: sent to the table, and kept here as sent. */
    reveal: (key: string, players: string[]) => { onReveal(key, players); setCodex(c => ({ ...c, [key]: players })); },
  };
}
