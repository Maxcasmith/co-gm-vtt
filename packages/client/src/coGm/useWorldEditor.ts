import { useCallback, useEffect, useState } from 'react';
import { blankWorldForm, type CodexReveals, type GmUpload, type GmNpcForm, type GmWorldAiPart, type GmWorldEntity, type GmWorldForm, type GmWorldKind, type GmWorldListing, type LoreSection } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch, gmPost } from './gmFetch.ts';
import { useHeld } from './useHeld.ts';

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
  // Held on this device (useHeld), per editor: the entry open and whether it has edits not saved. A saved one with none
  // is read again on coming back (the AI may have filled it since); one with edits comes back as it was left.
  const [entry, setEntry] = useHeld<OpenEntry | null>(campaignId, `${start}:entry`, null);
  const [dirty, setDirty] = useHeld(campaignId, `${start}:dirty`, false);
  /** A change to the open entry: held as not saved. */
  const setDraft = (change: (e: OpenEntry | null) => OpenEntry | null) => { setEntry(change); setDirty(true); };
  /** Lore sections typed and not saved yet: laid over the stored lore when it's read. */
  const [loreDrafts, setLoreDrafts] = useHeld<Partial<Record<LoreSection, string>>>(campaignId, `${start}:lore`, {});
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
    if (entry?.slug && !dirty) void gmFetch<GmWorldEntity>(campaignId, `world/${entry.kind}/${entry.slug}`, platform).then(setEntry, () => setEntry(null));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tab === 'lore' && !lore) void gmFetch<Record<LoreSection, string>>(campaignId, 'world/lore', platform).then(l => setLore({ ...l, ...loreDrafts }), () => {});
  }, [tab, lore, campaignId, platform]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Runs one request, showing what it's doing and why it failed. */
  const run = async (what: string, job: () => Promise<void>) => {
    setBusy(what); setError(null);
    try { await job(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(null); }
  };
  const kind = tab === 'lore' ? null : tab;

  return {
    tab, lists, entry, lore, codex, members, busy, error,
    /** Reads one kind's list again (the folder tree made, renamed or deleted one). */
    refresh,
    setTab: (t: WorldTab) => { setTab(t); setEntry(null); setDirty(false); setMembers([]); setError(null); },
    newEntry: () => kind && (setEntry({ kind, slug: '', form: blankWorldForm(kind), notes: '' }), setDirty(false), setMembers([])),
    open: (slug: string) => kind && run('open', async () => { setEntry(await gmFetch<GmWorldEntity>(campaignId, `world/${kind}/${slug}`, platform)); setDirty(false); setMembers([]); }),
    edit: (form: GmWorldForm) => setDraft(e => e && { ...e, form }),
    /** A person's picture (cropped, base64): kept with the game's uploads, on the form till it's saved. */
    uploadPortrait: (base64image: string) => run('picture', async () => {
      const made = await gmPost<GmUpload>(campaignId, 'uploads', { base64image }, platform);
      setDraft(e => e && { ...e, form: { ...(e.form as GmNpcForm), portrait: made.url } });
    }),
    setNotes: (notes: string) => setDraft(e => e && { ...e, notes }),
    save: () => entry && run('save', async () => {
      const { slug } = await gmPost<{ slug: string }>(campaignId, `world/${entry.kind}`, { ...(entry.slug ? { slug: entry.slug } : {}), form: entry.form, notes: entry.notes }, platform);
      setEntry(e => e && { ...e, slug });
      setDirty(false);
      await Promise.all([refresh(entry.kind), entry.kind === 'npc' ? refresh('location') : null]);
    }),
    remove: (k: GmWorldKind, slug: string) => run('delete', async () => {
      await gmPost(campaignId, `world/${k}/${slug}`, {}, platform, 'DELETE');
      if (entry?.slug === slug) { setEntry(null); setDirty(false); }
      await refresh(k);
    }),
    /** One AI helper (docs/CO-GM.md, NPCs): a whole one from an idea, or a rival faction, opens as a new draft; the open
     * one's empty fields, or one `field` again, go into its draft; a group of people come back as forms to save each. */
    ai: (part: GmWorldAiPart, idea: string, field?: string) => {
      const k = entry?.kind ?? kind;
      const fresh = part === 'whole' || part === 'people';
      if (!k || (!fresh && !entry)) return;
      return run('ai', async () => {
        const body = { kind: k, part, ...(idea.trim() ? { idea } : {}), ...(fresh ? {} : { form: entry!.form }), ...(field ? { field } : {}) };
        const { forms } = await gmPost<{ forms: GmWorldForm[] }>(campaignId, 'world/ai', body, platform);
        if (part === 'factionNpcs' || part === 'people') { setMembers(forms); return; }
        if (!forms[0]) return;
        if (part === 'whole' || part === 'rival') { setDraft(() => ({ kind: k, slug: '', form: forms[0]!, notes: '' })); setMembers([]); return; }
        // The AI writes the profile; a faction's colour and a person's picture aren't part of it, so they stay.
        setDraft(e => e && { ...e, form: { ...e.form, ...forms[0]! } as GmWorldForm });
      });
    },
    /** The face sets' faces for the open person's race and gender (both when unset): Pick a Face. */
    faces: () => {
      const f = entry?.form as GmNpcForm | undefined;
      return gmFetch<string[]>(campaignId, `faces?${new URLSearchParams({ race: f?.race ?? '', gender: f?.gender ?? '' })}`, platform);
    },
    /** The open person's picture drawn by the AI (the Images switch) from their name and look, on the form till saved. */
    drawPortrait: () => entry?.kind === 'npc' && run('picture', async () => {
      const f = entry.form as GmNpcForm;
      const appearance = [[f.gender, f.race, f.occupation].filter(Boolean).join(' '), f.role].filter(Boolean).join(', ');
      const { url } = await gmPost<{ url: string }>(campaignId, 'encounters/portrait', { name: f.name, appearance, isBoss: false }, platform);
      setDraft(e => e && { ...e, form: { ...(e.form as GmNpcForm), portrait: url } });
    }),
    saveMember: (form: GmWorldForm) => run('save', async () => {
      await gmPost(campaignId, 'world/npc', { form }, platform);
      setMembers(m => m.filter(x => x !== form));
      await refresh('npc');
    }),
    editLore: (section: LoreSection, text: string) => { setLore(l => l && { ...l, [section]: text }); setLoreDrafts(d => ({ ...d, [section]: text })); },
    saveLore: (section: LoreSection) => lore && run('lore', async () => {
      await gmPost(campaignId, 'world/lore', { section, text: lore[section] }, platform, 'PUT');
      setLoreDrafts(({ [section]: _saved, ...rest }) => rest);
    }),
    /** Who knows `key` now: sent to the table, and kept here as sent. */
    reveal: (key: string, players: string[]) => { onReveal(key, players); setCodex(c => ({ ...c, [key]: players })); },
  };
}
