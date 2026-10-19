// Runnable check for background dungeon-crawl generation — `LLM_STUB=1 tsx src/dungeon/crawlGen.selfcheck.ts`
// from packages/api. Red while it generates; a crash part-way is rolled back and carried on from the
// step it stopped at; green, with its dungeon, opening quest and saved adventure, once done.
import assert from 'node:assert';
import {
  deleteCampaign, getWorldMeta, listQuestIds, loadDungeons, readCampaignFile, readManifest, readWorldStatus, writeCampaignFile, writeWorldMeta,
} from '../storage.ts';
import { deleteSavedAdventure, isSavedAdventureBuilding, startSavedAdventure } from '../adventures/storage.ts';
import { mirrorGeneration } from '../storage/mirror.ts';
import { runCrawlGen } from './crawlGen.ts';

const SLUG = '__selfcheck-crawlgen__';
await deleteCampaign(SLUG);
const adventure = await startSavedAdventure('Crawl Test', 'dungeon-crawl');
const status = async () => readWorldStatus(SLUG, (await getWorldMeta(SLUG))!);
try {
  // What /generate writes — then the premise step was cut off by a crash after writing world.md.
  await mirrorGeneration(SLUG, adventure, () => Promise.all([
    writeWorldMeta(SLUG, { id: 'c', name: 'Crawl Test', campaignDir: SLUG, type: 'dungeon-crawl', partySize: 4, generating: {}, savedAdventure: adventure, testWorld: true }),
    writeCampaignFile(SLUG, 'meta.json', JSON.stringify({ tags: ['fantasy'], concept: { name: 'Crawl', description: 'A crawl.' } })),
    writeCampaignFile(SLUG, 'crawlgen.json', '{}'),
  ]));
  assert.strictEqual(await status(), 'pending', 'red');
  await writeCampaignFile(SLUG, 'world.md', 'HALF');
  await writeCampaignFile(SLUG, 'genjournal/premise.json', JSON.stringify({ text: [`campaigns/${SLUG}/world.md`], media: [] }));

  await runCrawlGen(SLUG);
  assert.strictEqual(await status(), 'ready', `green: ${JSON.stringify((await getWorldMeta(SLUG))!.generating)}`);
  assert.notStrictEqual(await readCampaignFile(SLUG, 'world.md'), 'HALF', 'the cut-off premise redone');
  const st = JSON.parse((await readCampaignFile(SLUG, 'crawlgen.json'))!) as { premise?: string; synopsis?: string; lore?: boolean; opening?: unknown[]; dungeonId?: string; quests?: boolean; storyboard?: boolean };
  assert.ok(st.premise !== undefined && st.synopsis !== undefined && st.lore && st.dungeonId && st.quests && st.storyboard, JSON.stringify(st));
  assert.strictEqual((await loadDungeons(SLUG)).length, 1, 'the dungeon saved');
  assert.ok((await getWorldMeta(SLUG))!.scenarioSynopsis, 'synopsis in world.json');
  assert.strictEqual((await readManifest(SLUG))?.worldTimeSecs, 19 * 3600, 'the clock starts at the synopsis\'s hour');
  assert.strictEqual((await listQuestIds(SLUG, 'open')).length, st.opening!.length, 'the opening quest, when the dungeon has one');
  assert.strictEqual(await isSavedAdventureBuilding(adventure), false, 'saved adventure finished');
  console.log('crawlGen selfcheck passed');
} finally {
  await Promise.all([deleteCampaign(SLUG), deleteSavedAdventure(adventure)]);
}
