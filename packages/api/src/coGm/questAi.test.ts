// The quest editor's AI helper (docs/CO-GM.md, Quests): the GM's idea becomes an unsaved questline draft, behind World
// Building. The goals pass is the VDM's own (quests/plan.ts writeGoals), stood in for here; the job call runs on the stub.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/quests/plan.ts', async orig => ({
  ...(await orig<object>()),
  writeGoals: async () => ({ shape: 'retrieve', needs: 'a dangerous place', goals: ['The bell is out of the pond'], tasks: ['Pull the bell from the pond'], questline: { name: 'The Drowned Bell', goals: ['The bell rings again'] } }),
}));

import { AI_GROUPS_OFF, type Character } from 'shared';
import { deleteCampaign, readQuestlines, writeCharacter, writeWorldMeta } from '@/storage.ts';
import { stubAdapter } from '@/providers/stub.ts';
import { writeGmQuest } from '@/coGm/questAi.ts';

const SLUG = '__test-gm-quest-ai__';
const hero = { id: 'a', name: 'Aria', level: 3, class: 'Fighter', classes: [{ class: 'Fighter', level: 3 }], species: 'Human', gold: 0, stats: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 10 }, maxHp: 28, inventory: [], equipment: {}, spells: [] } as unknown as Character;
const meta = (world: boolean) => writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: { ...AI_GROUPS_OFF, world }, vdmTagged: false } });
const refusal = (p: Promise<unknown>) => p.then(() => null, (e: Error) => e.message);
const JOB = JSON.stringify({ name: 'Raise the bell', description: 'The chapel bell fell into the millpond. Nobody in the village can swim down to it.', giver: '', rewardText: 'A purse from the chapel box', gold: 99999 });

beforeEach(async () => {
  await deleteCampaign(SLUG).catch(() => {});
  await writeCharacter(SLUG, 'a', hero);
});
afterEach(() => { vi.restoreAllMocks(); });
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('writing a quest from an idea', () => {
  it('is refused with World Building off', async () => {
    await meta(false);
    expect(await refusal(writeGmQuest(SLUG, { idea: 'a sunken bell' }))).toMatch(/Quests and Plot Hooks/);
  });

  it('returns an unsaved draft: the job, its goals, its pay held to the pay cap', async () => {
    await meta(true);
    vi.spyOn(stubAdapter, 'stream').mockImplementation(async () => JOB);
    const draft = await writeGmQuest(SLUG, { idea: 'a sunken bell' });
    expect(draft.line).toMatchObject({ id: '', name: 'The Drowned Bell', goals: [{ text: 'The bell rings again' }], reward: { text: 'A purse from the chapel box', coin: { denom: 'gold', amount: 75 * 3 } } });
    expect(draft.quests).toMatchObject([{ id: '', name: 'Raise the bell', status: 'undiscovered', goals: [{ text: 'The bell is out of the pond', task: 'Pull the bell from the pond' }] }]);
    expect(await readQuestlines(SLUG)).toEqual([]);
  });

  it('refuses an empty idea', async () => {
    await meta(true);
    expect(await refusal(writeGmQuest(SLUG, { idea: '  ' }))).toMatch(/Describe/);
  });
});
