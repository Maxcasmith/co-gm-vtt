// Planning VDM, in the background, when a window's end event fires with nobody having stopped it (engine.ts, the
// `consequence` effect): the consequence call. It reads the plan, what happened unopposed and what the party did
// meanwhile, and says what that did to the quest — it goes on (the loss logged, the stakes raised, a daily window armed
// again for tomorrow) or the chance is gone for good and the quest fails (Max, 2026-11-20).
import type { EventEffect } from 'shared';
import { stripDmTags } from 'shared';
import { appendEntityNotes, getConfig, readQuestsById } from '@/storage.ts';
import { getFeatureProvider, type StoryProviderAdapter } from '@/providers/index.ts';
import { planningStream } from '@/planningProgress.ts';
import { parseLlmJson } from '@/utils/llmJson.ts';
import { readPlan, writePlan } from '@/quests/plan.ts';
import type { QuestPlan } from '@/quests/planTypes.ts';
import { applyEffects } from '@/effects.ts';
import { readChatContext } from '@/partyGroups.ts';
import { logError } from '@/logger.ts';
import { addEvents } from './store.ts';
import { repeatPair } from './write.ts';

export interface Consequence { verdict: 'continue' | 'failed'; log: string; stakes?: string; rearm: boolean }
type Missed = Extract<EventEffect, { type: 'consequence' }>;

export function buildConsequencePrompt(plan: QuestPlan, questName: string, missed: string, daily: boolean, meanwhile: string): string {
  return `You are the Planning VDM of a tabletop RPG. In the quest "${questName}", something happened while the party wasn't there to see it or stop it. Decide what that did to the quest.

## The plan (DM eyes only)
Truth: ${plan.truth}${plan.villain ? `\nBehind it: ${plan.villain.name} — ${plan.villain.what}` : ''}
What the giver wants: ${plan.wants}
Stakes: ${plan.stakes}

## What happened, unopposed
${missed}
(${daily ? 'It happens every day until the quest is settled.' : 'It was a single chance.'})

## What the party was doing meanwhile
${meanwhile || '(nothing recorded)'}

Decide one question: can the party still do what they were asked, at all? Read what happened literally. If it says the thing they came for is gone, has left for good, is over or is dead, the answer is no: "failed". If it can happen again or be put right later, the loss is real but not final: "continue".

Return ONLY JSON:
{ "verdict": "continue | failed", "log": "one sentence for the quest log, as the party would come to hear of it", "stakes": "the stakes now, if they changed, else null", "rearm": true or false — whether it will happen again on its next day }`;
}

export function readConsequence(raw: string): Consequence | null {
  try {
    const got = parseLlmJson<Record<string, unknown> | null>(raw);
    const log = typeof got?.log === 'string' ? got.log.trim() : '';
    if (!got || !log || (got.verdict !== 'continue' && got.verdict !== 'failed')) return null;
    return { verdict: got.verdict, log, ...(typeof got.stakes === 'string' && got.stakes.trim() && got.stakes !== 'null' ? { stakes: got.stakes.trim() } : {}), rearm: got.rearm === true };
  } catch { return null; }
}

/** The missed window's consequence, applied: the quest's log and the giver's notes, the plan's stakes, tomorrow's pair
 * of events for a daily window — or the quest failed. No answer (a failed call) brings a daily window back and logs
 * nothing. */
export async function settleMiss(cid: string, fx: Missed, at: number, adapter?: StoryProviderAdapter): Promise<Consequence | null> {
  const [plan, [quest]] = await Promise.all([readPlan(cid, fx.quest), readQuestsById(cid, [fx.quest])]);
  if (!quest || quest.status !== 'open') return null;
  let got: Consequence | null = null;
  try {
    if (plan) {
      const meanwhile = (await readChatContext(cid, 'all')).slice(-12).map(m => `${m.senderName}: ${stripDmTags(m.text).replace(/\s+/g, ' ').slice(0, 300)}`).join('\n');
      const provider = adapter ?? getFeatureProvider(await getConfig(), 'questGeneration');
      got = readConsequence(await planningStream(cid, 'storyEventMissed', `What came of "${quest.name}" unattended`, provider, buildConsequencePrompt(plan, quest.name, fx.missed, !!fx.repeat, meanwhile)));
    }
    if (got?.verdict === 'failed') {
      await applyEffects(cid, [{ type: 'quest_fail', id: quest.id, why: got.log }], 'all');
      return got;
    }
    if (got && plan) {
      await Promise.all([
        applyEffects(cid, [{ type: 'quest_update', id: quest.id, entry: got.log }], 'all'),
        plan.giver ? appendEntityNotes(cid, 'npc', plan.giver, got.log, '## Observed') : null,
        got.stakes ? writePlan(cid, { ...plan, stakes: got.stakes }) : null,
      ]);
    }
  } catch (err) { logError('storyEvents:consequence', err); }
  if (fx.repeat && (got ? got.rearm : true)) await addEvents(cid, repeatPair(fx.quest, fx.repeat, at));
  return got;
}
