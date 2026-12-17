import { useCallback, useEffect, useState } from 'react';
import type { GmQuestline, GmWorldListing, Quest, QuestGoal } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch, gmPost } from './gmFetch.ts';
import { useHeld } from './useHeld.ts';

/** A goal as the editor holds it: a new one has no id or status until it's saved (api coGm/questEdit.ts gives them). */
export type GoalDraft = Pick<QuestGoal, 'text' | 'task'> & Partial<QuestGoal>;
export type QuestDraft = Omit<Partial<Quest>, 'goals'> & { name: string; description: string; goals: GoalDraft[] };
export type QuestlineDraft = { line: Omit<GmQuestline['line'], 'goals'> & { goals: GoalDraft[] }; quests: QuestDraft[] };

const blankQuest = (): QuestDraft => ({ name: '', description: '', status: 'undiscovered', goals: [] });
const blankLine = (): QuestlineDraft => ({ line: { id: '', name: '', status: 'dormant', source: 'generated', questIds: [], goals: [] }, quests: [blankQuest()] });

/**
 * The quest editor's state (docs/CO-GM.md, Quests): the game's questlines, the one open (a draft until Save), and the
 * people and places a questline is handed in to. The AI only ever fills the draft. `wanted`: a quest to open the
 * questline of, once the lines are read; `onWantedOpen` says it's been dealt with. `onSaved`: the stored lines changed.
 */
export function useQuestEditor(campaignId: string, platform: Platform, { wanted, onWantedOpen, onSaved }: { wanted?: string | null | undefined; onWantedOpen?: (() => void) | undefined; onSaved?: (() => void) | undefined } = {}) {
  const [lines, setLines] = useState<GmQuestline[]>([]);
  const [loaded, setLoaded] = useState(false);
  /** The quest last opened by `wanted`: the form brings it into view. */
  const [shown, setShown] = useState<string | null>(null);
  // Held on this device (useHeld): the questline open and whether it has edits not saved. A saved one with none is read
  // again on coming back (the VDM may have moved it on since); one with edits comes back as it was left.
  const [open, setOpen] = useHeld<QuestlineDraft | null>(campaignId, 'quest:open', null);
  const [dirty, setDirty] = useHeld(campaignId, 'quest:dirty', false);
  const keep = (line: QuestlineDraft | null) => { setOpen(line); setDirty(false); };
  const [people, setPeople] = useState<GmWorldListing[]>([]);
  const [places, setPlaces] = useState<GmWorldListing[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => gmFetch<GmQuestline[]>(campaignId, 'questlines', platform).then(list => { setLines(list); return list; }, () => null), [campaignId, platform]);
  useEffect(() => {
    void refresh().then(list => {
      // A held questline saved and not edited since: as stored now (gone: closed).
      if (list && open?.line.id && !dirty) { const now = list.find(l => l.line.id === open.line.id); keep(now ? structuredClone(now) : null); }
      setLoaded(!!list);
    });
    void gmFetch<GmWorldListing[]>(campaignId, 'world/npc', platform).then(setPeople, () => {});
    void gmFetch<GmWorldListing[]>(campaignId, 'world/location', platform).then(setPlaces, () => {});
  }, [campaignId, platform, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!wanted || !loaded) return;
    const line = lines.find(l => l.quests.some(q => q.id === wanted));
    // Already open: left as it is, edits and all.
    if (line && line.line.id !== open?.line.id) keep(structuredClone(line));
    setError(line ? null : 'That quest is in no questline here.');
    setShown(line ? wanted : null);
    onWantedOpen?.();
  }, [wanted, loaded, lines]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (what: string, job: () => Promise<void>) => {
    setBusy(what); setError(null);
    try { await job(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(null); }
  };
  const id = open?.line.id ?? '';

  return {
    lines, open, shown, people, places, busy, error,
    newLine: () => { keep(blankLine()); setError(null); },
    pick: (l: GmQuestline) => { keep(structuredClone(l)); setError(null); },
    edit: (next: QuestlineDraft) => { setOpen(next); setDirty(true); },
    addQuest: () => { setOpen(o => o && { ...o, quests: [...o.quests, blankQuest()] }); setDirty(true); },
    save: () => open && run('save', async () => { keep(await gmPost<GmQuestline>(campaignId, 'questlines', open, platform)); await refresh(); onSaved?.(); }),
    resolve: () => id && run('resolve', async () => { keep(await gmPost<GmQuestline>(campaignId, `questlines/${id}/resolve`, {}, platform)); await refresh(); onSaved?.(); }),
    remove: () => run('delete', async () => {
      if (id) await gmPost(campaignId, `questlines/${id}`, {}, platform, 'DELETE');
      keep(null);
      await refresh();
      onSaved?.();
    }),
    /** A whole draft from the GM's idea, unsaved, in place of the one open. */
    ai: (idea: string) => run('ai', async () => { setOpen(await gmPost<GmQuestline>(campaignId, 'questlines/ai', { idea }, platform)); setDirty(true); }),
  };
}
