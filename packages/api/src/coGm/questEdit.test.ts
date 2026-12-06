// The GM's quest editor (docs/CO-GM.md, Quests): questlines and quests written by hand into the VDM's own stores,
// hidden from players until Open, handed in (and paid once) by Resolve. No model call.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { currencyAmount, type Character, type Quest } from 'shared';
import { deleteCampaign, getCharacter, readQuest, readQuestline, writeCharacter, writeWorldMeta } from '@/storage.ts';
import { questLogUpdate } from '@/quests/questLog.ts';
import { deleteGmQuestline, listGmQuestlines, resolveGmQuestline, saveGmQuestline } from '@/coGm/questEdit.ts';
import { AI_GROUPS_OFF } from 'shared';

const SLUG = '__test-gm-quest-edit__';
const hero = (id: string, name: string) => ({
  id, name, level: 3, class: 'Fighter', classes: [{ class: 'Fighter', level: 3 }], species: 'Human', gold: 0,
  stats: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 10 }, maxHp: 28, inventory: [], equipment: {}, spells: [],
}) as unknown as Character;
const refusal = (p: Promise<unknown>) => p.then(() => null, (e: Error) => e.message);
const draft = (extra: { status?: Quest['status'] } = {}) => ({
  line: { name: 'The Drowned Bell', goals: [{ text: 'The bell hangs in the chapel tower' }], reward: { text: '40 gold from the warden', coin: { denom: 'gold', amount: 40 } }, resolver: { kind: 'npc', id: 'warden-osk' } },
  quests: [{ name: 'Raise the bell', description: 'The bell lies in the millpond.', goals: [{ text: 'The bell is out of the pond', task: 'Pull the bell from the pond' }], ...extra }],
});

beforeAll(async () => {
  await writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
});
beforeEach(async () => {
  await deleteCampaign(SLUG).catch(() => {});
  await writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  for (const [id, name] of [['a', 'Aria'], ['b', 'Bex']]) await writeCharacter(SLUG, id!, hero(id!, name!));
});
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('saving a questline', () => {
  it('writes the questline and its quests into the stores the VDM reads, the quests hidden from players', async () => {
    const { line, quests } = await saveGmQuestline(SLUG, draft());
    expect(await readQuestline(SLUG, line.id)).toMatchObject({ name: 'The Drowned Bell', status: 'dormant', source: 'generated', questIds: [quests[0]!.id], resolver: { kind: 'npc', id: 'warden-osk' }, reward: { coin: { denom: 'gold', amount: 40 } } });
    expect(await readQuest(SLUG, quests[0]!.id)).toMatchObject({ status: 'undiscovered', questlineId: line.id, goals: [{ text: 'The bell is out of the pond', task: 'Pull the bell from the pond', status: 'open' }] });
    expect((await questLogUpdate(SLUG)).quests).toEqual([]);
    expect(await listGmQuestlines(SLUG)).toMatchObject([{ line: { id: line.id }, quests: [{ name: 'Raise the bell' }] }]);
  });

  it('opening a quest puts it in the players\' log and makes its questline active; edits keep what the editor never shows', async () => {
    const saved = await saveGmQuestline(SLUG, draft());
    const open = await saveGmQuestline(SLUG, { line: saved.line, quests: [{ ...saved.quests[0]!, status: 'open' }] });
    expect(open.line.status).toBe('active');
    expect((await questLogUpdate(SLUG)).quests.map(q => q.name)).toEqual(['Raise the bell']);
    expect(open.quests[0]!.addedAt).toBe(saved.quests[0]!.addedAt);
  });

  it('deletes a quest taken out while hidden, and refuses to take out one players have seen', async () => {
    const saved = await saveGmQuestline(SLUG, { ...draft(), quests: [...draft().quests, { name: 'Find the ropes', description: '' }] });
    const [first, second] = saved.quests;
    await saveGmQuestline(SLUG, { line: saved.line, quests: [first] });
    expect(await readQuest(SLUG, second!.id)).toBeNull();
    await saveGmQuestline(SLUG, { line: saved.line, quests: [{ ...first!, status: 'open' }] });
    expect(await refusal(saveGmQuestline(SLUG, { line: saved.line, quests: [{ name: 'Something else' }] }))).toMatch(/seen/);
  });

  it('refuses what does not add up', async () => {
    expect(await refusal(saveGmQuestline(SLUG, { ...draft(), line: { ...draft().line, name: '' } }))).toMatch(/name/);
    expect(await refusal(saveGmQuestline(SLUG, { ...draft(), quests: [] }))).toMatch(/1 to/);
    expect(await refusal(saveGmQuestline(SLUG, { ...draft(), line: { ...draft().line, status: 'resolved' } }))).toMatch(/Resolve/);
    expect(await refusal(saveGmQuestline(SLUG, { ...draft(), line: { ...draft().line, reward: { text: '', coin: { denom: 'gold', amount: -1 } } } }))).toMatch(/coin/);
  });
});

describe('resolving and deleting', () => {
  it('hands it in once: the coin split among the party, never twice', async () => {
    const saved = await saveGmQuestline(SLUG, draft({ status: 'open' }));
    const done = await resolveGmQuestline(SLUG, saved.line.id);
    expect(done.line).toMatchObject({ status: 'resolved', reward: { paid: true } });
    const gold = async (id: string) => currencyAmount((await getCharacter(SLUG, id))!, 'gold');
    expect((await gold('a')) + (await gold('b'))).toBe(40);
    expect(await refusal(resolveGmQuestline(SLUG, saved.line.id))).toMatch(/already/);
    expect((await gold('a')) + (await gold('b'))).toBe(40);
  });

  it('deletes a questline players never saw, and refuses one they have', async () => {
    const hidden = await saveGmQuestline(SLUG, draft());
    await deleteGmQuestline(SLUG, hidden.line.id);
    expect(await readQuestline(SLUG, hidden.line.id)).toBeNull();
    expect(await readQuest(SLUG, hidden.quests[0]!.id)).toBeNull();
    const seen = await saveGmQuestline(SLUG, draft({ status: 'open' }));
    expect(await refusal(deleteGmQuestline(SLUG, seen.line.id))).toMatch(/seen/);
  });
});
