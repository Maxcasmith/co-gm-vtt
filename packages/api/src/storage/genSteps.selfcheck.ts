// Runnable check for crash-safe generation steps — `tsx src/storage/genSteps.selfcheck.ts` from
// packages/api. A step that throws loses the files it created (and their saved-adventure copies) but
// keeps the ones it only overwrote; a step that settles done keeps everything; a journal left by a
// crash is rolled back unless its step was recorded done.
import assert from 'node:assert';
import path from 'path';
import { deleteCampaign, listEntitySlugs, readCampaignFile, writeCampaignFile, writeEntityPart } from '../storage.ts';
import { deleteSavedAdventure, startSavedAdventure } from '../adventures/storage.ts';
import { genStep, rollBackUnfinished } from './genSteps.ts';
import { mirrorGeneration, SAVED_ADVENTURES_DIR } from './mirror.ts';
import { getTextStore } from './index.ts';

const SLUG = '__selfcheck-gensteps__';
await deleteCampaign(SLUG);
const adventure = await startSavedAdventure('Steps Test', 'campaign');
const saved = (file: string) => getTextStore().get(path.join(SAVED_ADVENTURES_DIR, adventure, file));
try {
  await mirrorGeneration(SLUG, adventure, async () => {
    await writeCampaignFile(SLUG, 'world.md', 'before');

    await assert.rejects(genStep(SLUG, 'boom', async () => {
      await writeEntityPart(SLUG, 'npc', 'new-npc', 'profile', '# New\n');
      await writeCampaignFile(SLUG, 'world.md', 'overwritten');
      throw new Error('model down');
    }, async () => true), /model down/);
    assert.deepStrictEqual(await listEntitySlugs(SLUG, 'npc'), [], 'the created NPC and its folder are gone');
    assert.strictEqual(await saved('entities/npc/new-npc/profile.md'), null, 'from the saved adventure too');
    assert.strictEqual(await readCampaignFile(SLUG, 'world.md'), 'overwritten', 'an overwritten file stays for the rerun');

    await genStep(SLUG, 'gave-up', async () => { await writeCampaignFile(SLUG, 'half.md', 'x'); }, async () => false);
    assert.strictEqual(await readCampaignFile(SLUG, 'half.md'), null, 'a step that settles not-done is rolled back');

    await genStep(SLUG, 'ok', async () => { await writeCampaignFile(SLUG, 'kept.md', 'x'); }, async () => true);
    assert.strictEqual(await readCampaignFile(SLUG, 'kept.md'), 'x', 'a done step keeps its files');

    // Crashes: one before its outcome was saved, one just after.
    await writeCampaignFile(SLUG, 'cut.md', 'x');
    await writeCampaignFile(SLUG, 'saved.md', 'x');
    await writeCampaignFile(SLUG, 'genjournal/cut.json', JSON.stringify({ text: [`campaigns/${SLUG}/cut.md`], media: [] }));
    await writeCampaignFile(SLUG, 'genjournal/saved.json', JSON.stringify({ text: [`campaigns/${SLUG}/saved.md`], media: [] }));
    assert.strictEqual(await rollBackUnfinished(SLUG, id => id === 'saved'), 1);
    assert.strictEqual(await readCampaignFile(SLUG, 'cut.md'), null, 'the cut-off step undone');
    assert.strictEqual(await readCampaignFile(SLUG, 'saved.md'), 'x', 'the saved step kept');
    assert.deepStrictEqual(await getTextStore().list(`campaigns/${SLUG}/genjournal`), [], 'journals cleared');
  });
  console.log('genSteps selfcheck passed');
} finally {
  await Promise.all([deleteCampaign(SLUG), deleteSavedAdventure(adventure)]);
}
