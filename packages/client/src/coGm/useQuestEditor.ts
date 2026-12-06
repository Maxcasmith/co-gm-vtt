import { useCallback, useEffect, useState } from 'react';
import type { GmQuestline, GmWorldListing, Quest, QuestGoal } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch, gmPost } from './gmFetch.ts';

/** A goal as the editor holds it: a new one has no id or status until it's saved (api coGm/questEdit.ts gives them). */
export type GoalDraft = Pick<QuestGoal, 'text' | 'task'> & Partial<QuestGoal>;
export type QuestDraft = Omit<Partial<Quest>, 'goals'> & { name: string; description: string; goals: GoalDraft[] };
export type QuestlineDraft = { line: Omit<GmQuestline['line'], 'goals'> & { goals: GoalDraft[] }; quests: QuestDraft[] };

const blankQuest = (): QuestDraft => ({ name: '', description: '', status: 'undiscovered', goals: [] });
const blankLine = (): QuestlineDraft => ({ line: { id: '', name: '', status: 'dormant', source: 'generated', questIds: [], goals: [] }, quests: [blankQuest()] });

/**
 * The quest editor's state (docs/CO-GM.md, Quests): the game's questlines, the one open (a draft until Save), and the
 * people and places a questline is handed in to. The AI only ever fills the draft.
 */
export function useQuestEditor(campaignId: string, platform: Platform) {
  const [lines, setLines] = useState<GmQuestline[]>([]);
  const [open, setOpen] = useState<QuestlineDraft | null>(null);
  const [people, setPeople] = useState<GmWorldListing[]>([]);
  const [places, setPlaces] = useState<GmWorldListing[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => gmFetch<GmQuestline[]>(campaignId, 'questlines', platform).then(setLines, () => {}), [campaignId, platform]);
  useEffect(() => {
    void refresh();
    void gmFetch<GmWorldListing[]>(campaignId, 'world/npc', platform).then(setPeople, () => {});
    void gmFetch<GmWorldListing[]>(campaignId, 'world/location', platform).then(setPlaces, () => {});
  }, [campaignId, platform, refresh]);

  const run = async (what: string, job: () => Promise<void>) => {
    setBusy(what); setError(null);
    try { await job(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(null); }
  };
  const id = open?.line.id ?? '';

  return {
    lines, open, people, places, busy, error,
    newLine: () => { setOpen(blankLine()); setError(null); },
    pick: (l: GmQuestline) => { setOpen(structuredClone(l)); setError(null); },
    edit: (next: QuestlineDraft) => setOpen(next),
    addQuest: () => setOpen(o => o && { ...o, quests: [...o.quests, blankQuest()] }),
    save: () => open && run('save', async () => { setOpen(await gmPost<GmQuestline>(campaignId, 'questlines', open, platform)); await refresh(); }),
    resolve: () => id && run('resolve', async () => { setOpen(await gmPost<GmQuestline>(campaignId, `questlines/${id}/resolve`, {}, platform)); await refresh(); }),
    remove: () => run('delete', async () => {
      if (id) await gmPost(campaignId, `questlines/${id}`, {}, platform, 'DELETE');
      setOpen(null);
      await refresh();
    }),
    /** A whole draft from the GM's idea, unsaved, in place of the one open. */
    ai: (idea: string) => run('ai', async () => { setOpen(await gmPost<GmQuestline>(campaignId, 'questlines/ai', { idea }, platform)); }),
  };
}
