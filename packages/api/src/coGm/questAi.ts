import type { GmQuestline } from 'shared';
import { getConfig } from '../storageConfig.ts';
import { listCharacters } from '../storage.ts';
import { withUsageTags } from '../usage.ts';
import { getFeatureProvider } from '../providers/index.ts';
import { focused } from '../utils/llmJson.ts';
import { CLEAR_PROSE } from '../clearProse.ts';
import { writeGoals } from '../quests/plan.ts';
import { PARTY_JOB } from '../quests/planPrompts.ts';
import { PAY_CAP_GP_PER_LEVEL } from '../quests/planTypes.ts';
import { aiOnFor } from './gate.ts';
import { GmRefusal } from './refusal.ts';
import { listWorld, readLore } from './worldEntities.ts';

// The quest editor's AI helper (docs/CO-GM.md, Quests; World Building): the GM's idea becomes a questline draft — its
// first quest, a reward, who hands it out — then its goals through the VDM's own goals pass and judge (quests/plan.ts
// writeGoals), so they meet the same checks the VDM's do. Nothing is saved: the GM edits it, then Save.

const MAX_IDEA = 1000;
const NOTHING = 'The AI gave nothing usable. Try again';

interface Job { name: string; description: string; giver: string; rewardText: string; gold: number }

export function jobPrompt(idea: string, level: number, overview: string, people: string[], places: string[], payCap: number): string {
  return `You are helping a Game Master write one quest for a party of level ${level} D&D 2024 characters.
${CLEAR_PROSE}
${PARTY_JOB}
${overview ? `The world: ${overview.slice(0, 1500)}\n` : ''}${people.length ? `People in this world: ${people.join(', ')}.\n` : ''}${places.length ? `Places in this world: ${places.join(', ')}.\n` : ''}
The Game Master's idea: "${idea}"

Write the job the party is offered: what is wrong, who asks, and what they will pay.
- "name": the quest's name, 2-6 words.
- "description": 2-4 sentences, what the party is told — the trouble and what is asked of them. No secrets the giver wouldn't say.
- "giver": who offers it — a name from the people above when one fits, otherwise a new name, or "" if a notice or rumour.
- "rewardText": the reward as the giver puts it, one short line.
- "gold": what it pays in gold, a whole number from 0 to ${payCap}.

Answer with JSON only: {"name": "...", "description": "...", "giver": "...", "rewardText": "...", "gold": 0}`;
}

export function checkJob(raw: unknown, payCap: number): Job | string {
  const r = (raw ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const name = s(r.name), description = s(r.description);
  if (!name || name.length > 80) return '"name" is missing or longer than 80 characters.';
  if (!description || description.length > 2000) return '"description" is missing or too long.';
  const gold = Math.round(Number(r.gold));
  if (!Number.isFinite(gold) || gold < 0) return `"gold" must be a whole number from 0 to ${payCap}.`;
  return { name, description, giver: s(r.giver).slice(0, 80), rewardText: s(r.rewardText).slice(0, 200), gold: Math.min(gold, payCap) };
}

/** A questline draft from the GM's idea, unsaved: its name and goals, its first quest with goals, its reward and giver. */
export async function writeGmQuest(cid: string, ask: { idea?: unknown }): Promise<GmQuestline> {
  if (!aiOnFor(cid, 'questGeneration')) throw new GmRefusal('AI is off for World Building in this game');
  const idea = typeof ask.idea === 'string' ? ask.idea.trim() : '';
  if (!idea || idea.length > MAX_IDEA) throw new GmRefusal(`Describe it in up to ${MAX_IDEA} characters`);
  const [chars, people, places, lore] = await Promise.all([listCharacters(cid), listWorld(cid, 'npc'), listWorld(cid, 'location'), readLore(cid)]);
  const level = chars.length ? Math.round(chars.reduce((t, c) => t + (c.level ?? 1), 0) / chars.length) : 1;
  const payCap = PAY_CAP_GP_PER_LEVEL.medium * level;
  const adapter = getFeatureProvider(await getConfig(), 'questGeneration');

  return withUsageTags({ campaign: cid }, async () => {
    const job = await focused('gm-quest-job', adapter, () => {}, jobPrompt(idea, level, lore.Overview ?? '', people.map(p => p.name), places.map(p => p.name), payCap), raw => checkJob(raw, payCap));
    if (!job) throw new GmRefusal(NOTHING);
    const goals = await writeGoals(adapter, { quest: { name: job.name, description: job.description }, giver: job.giver || 'a notice', town: '' }, { starting: true, heroes: chars.map(c => c.name) });
    if (!goals?.questline) throw new GmRefusal(NOTHING);
    const giver = people.find(p => p.name.toLowerCase() === job.giver.toLowerCase());
    return {
      line: {
        id: '', name: goals.questline.name, status: 'dormant', source: 'generated', questIds: [],
        goals: goals.questline.goals.map((text, i) => ({ id: `g${i + 1}`, text, status: 'open' as const })),
        ...(job.rewardText || job.gold ? { reward: { text: job.rewardText, ...(job.gold ? { coin: { denom: 'gold' as const, amount: job.gold } } : {}) } } : {}),
        ...(giver ? { resolver: { kind: 'npc' as const, id: giver.slug } } : {}),
      },
      quests: [{
        id: '', questlineId: '', name: job.name, description: job.description, status: 'undiscovered', log: [], addedAt: '',
        goals: goals.goals.map((text, i) => ({ id: `q${i + 1}`, text, ...(goals.tasks[i] ? { task: goals.tasks[i]! } : {}), status: 'open' as const })),
        ...(giver ? { relatedNpc: giver.slug } : {}),
      }],
    };
  });
}
