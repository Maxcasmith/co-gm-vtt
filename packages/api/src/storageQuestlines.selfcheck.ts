// Questline storage and the one door every quest comes through (storageWorld.ts upsertQuests, docs/QUESTLINES.md):
// a quest without a questline gets one, dormant; a questline learns of each quest it holds; a dungeon beat's questline
// is its thread's and lives in its dungeon; a quest file from before questlines reads with the questline it would have
// had. Run with `LLM_STUB=1 npx tsx src/storageQuestlines.selfcheck.ts` from packages/api.
import assert from 'node:assert';
import { deleteCampaign, campaignDir, newQuest, readQuest, readQuestline, readQuestlines, readQuests, upsertQuestlines, upsertQuests, VISIBLE_QUEST_STATUSES } from './storage.ts';
import path from 'path';
import { getTextStore } from './storage/index.ts';

const SLUG = '__selfcheck-questlines__';
const today = '2026-11-09';

async function main() {
  await deleteCampaign(SLUG);

  // A one-off: its own questline, dormant, named for it, resolved by its giver.
  await upsertQuests(SLUG, [{ id: 'lost-dog', name: 'The Lost Dog', description: 'Find the dog.', status: 'undiscovered', log: [], addedAt: today, relatedNpc: 'old-tam' }]);
  const dog = await readQuest(SLUG, 'lost-dog');
  assert.strictEqual(dog?.questlineId, 'ql-lost-dog', 'a quest without a questline gets its own');
  assert.deepStrictEqual(dog?.goals, [], 'and no goals until it is taken');
  const line = await readQuestline(SLUG, 'ql-lost-dog');
  assert.deepStrictEqual([line?.status, line?.name, line?.questIds, line?.resolver, line?.source], ['dormant', 'The Lost Dog', ['lost-dog'], { kind: 'npc', id: 'old-tam' }, 'generated'], 'its questline: dormant, its name, its giver');

  // Written again: no second questline, no duplicate id.
  await upsertQuests(SLUG, [{ ...dog!, status: 'open' }]);
  assert.deepStrictEqual((await readQuestline(SLUG, 'ql-lost-dog'))?.questIds, ['lost-dog'], 'a quest is listed once');
  assert.strictEqual((await readQuestlines(SLUG)).length, 1, 'one questline, not two');

  // A second quest in an existing questline: the questline learns of it, in order.
  await upsertQuests(SLUG, [{ id: 'dog-thief', name: 'The Dog Thief', description: 'Find who took it.', status: 'open', log: [], addedAt: today, questlineId: 'ql-lost-dog', goals: [] }]);
  assert.deepStrictEqual((await readQuestline(SLUG, 'ql-lost-dog'))?.questIds, ['lost-dog', 'dog-thief'], 'the next quest joins the questline');

  // Two in one write, same questline: both listed (the door runs them one at a time per questline).
  await upsertQuests(SLUG, ['a', 'b'].map(id => ({ id: `dog-${id}`, name: id, description: '', status: 'open' as const, log: [], addedAt: today, questlineId: 'ql-lost-dog', goals: [] })));
  assert.deepStrictEqual((await readQuestline(SLUG, 'ql-lost-dog'))?.questIds, ['lost-dog', 'dog-thief', 'dog-a', 'dog-b'], 'no write lost to another');

  // A dungeon strand's quest: its questline lives in the dungeon — no file here.
  const beat = newQuest({ id: 'free-nell', name: 'Free Nell', description: '- Free her.', status: 'open', log: [], addedAt: today, sourceDungeonId: 'dng-1', questlineId: 'dng-1:the-captive' });
  assert.strictEqual(beat.questlineId, 'dng-1:the-captive', 'a strand\'s quest keeps its questline');
  await upsertQuests(SLUG, [beat]);
  assert.strictEqual(await readQuestline(SLUG, 'dng-1:the-captive'), null, 'and its questline is not filed with the world\'s');

  // A quest file from before questlines: read with the questline it would have had.
  await getTextStore().put(path.join(campaignDir(SLUG), 'quests', 'open', 'old-one.json'), JSON.stringify({ id: 'old-one', name: 'Old', description: '', status: 'open', log: [], addedAt: '2026-01-01' }));
  const old = await readQuest(SLUG, 'old-one');
  assert.deepStrictEqual([old?.questlineId, old?.goals], ['ql-old-one', []], 'an old quest reads with its questline and no goals');

  // Failed: filed under its own status, seen by the players.
  await upsertQuests(SLUG, [{ ...(await readQuest(SLUG, 'dog-thief'))!, status: 'failed' }]);
  assert.strictEqual((await readQuest(SLUG, 'dog-thief'))?.status, 'failed', 'a failed quest is filed as failed');
  assert.ok((await readQuests(SLUG, VISIBLE_QUEST_STATUSES)).some(q => q.id === 'dog-thief'), 'and the quest log shows it');

  // Questlines written whole, read by state.
  const ql = (await readQuestline(SLUG, 'ql-lost-dog'))!;
  await upsertQuestlines(SLUG, [{ ...ql, status: 'active', goals: [{ id: 'g1', text: 'The dog is home.', status: 'open' }] }]);
  assert.deepStrictEqual((await readQuestlines(SLUG, ['active'])).map(l => l.id), ['ql-lost-dog'], 'read by state');
  assert.strictEqual((await readQuestlines(SLUG, ['dormant'])).length, 0);
}

main()
  .then(() => console.log('questline storage selfcheck: OK'))
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => deleteCampaign(SLUG))
  .finally(() => process.exit(process.exitCode ?? 0));
