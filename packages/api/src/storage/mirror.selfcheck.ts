// Runnable check for saved adventures generated alongside their game — `tsx src/storage/mirror.selfcheck.ts`
// from packages/api. A generation run writes; play happens part-way through it, outside the run; the
// saved adventure ends up with every generation write and none of the play.
import assert from 'node:assert';
import path from 'path';
import type { WorldMapState } from 'shared';
import {
  appendChatLog, deleteCampaign, getWorldMeta, readCampaignFile, readWorldMap, updateCampaignFile, updateWorldMap,
  updateWorldMeta, upsertQuests, writeCampaignFile, writeEntityPart, writeWorldMap, writeWorldMeta,
} from '../storage.ts';
import { copyAdventureToCampaign, deleteSavedAdventure, finishSavedAdventure, isSavedAdventureBuilding, loadSavedAdventureMeta, startSavedAdventure } from '../adventures/storage.ts';
import { addPlacesInside } from '../worldMap.ts';
import { mirrorGeneration, outsideMirror, SAVED_ADVENTURES_DIR } from './mirror.ts';
import { getTextStore } from './index.ts';

const SLUG = '__selfcheck-mirror__';
const COPY = '__selfcheck-mirror-copy__';
const map: WorldMapState = {
  seed: 's', roads: [], groupHexes: { red: { q: 0, r: 0 } }, towns: { red: 'town' },
  locations: { town: { name: 'Town', hex: { q: 0, r: 0 }, kind: 'settlement', known: true, revealed: true, aliases: [] } },
};

await Promise.all([deleteCampaign(SLUG), deleteCampaign(COPY)]);
const adventure = await startSavedAdventure('Mirror Test', 'campaign');
const saved = (file: string) => getTextStore().get(path.join(SAVED_ADVENTURES_DIR, adventure, file));
try {
  assert.strictEqual(await isSavedAdventureBuilding(adventure), true, 'building from the start');

  let generationPaused!: () => void;
  let resumeGeneration!: () => void;
  const paused = new Promise<void>(r => { generationPaused = r; });
  const resumed = new Promise<void>(r => { resumeGeneration = r; });

  const generation = mirrorGeneration(SLUG, adventure, async () => {
    await writeWorldMeta(SLUG, { id: 'w', name: 'Mirror World', campaignDir: SLUG, type: 'campaign', savedAdventure: adventure, seal: { reason: 'Shut.', asked: false } });
    await writeWorldMap(SLUG, map);
    await writeCampaignFile(SLUG, 'world.md', '# Mirror World\n');
    await writeEntityPart(SLUG, 'npc', 'keeper', 'profile', '# Keeper\n');
    await upsertQuests(SLUG, [{ id: 'lost-ring', name: 'Lost Ring', description: 'Find it.', status: 'undiscovered', log: [], addedAt: '2026-10-01' }]);
    generationPaused();
    await resumed;
    // Background passes, while the party plays.
    await updateWorldMap(SLUG, m => addPlacesInside(m, 'town', [{ slug: 'inn', name: 'Inn' }]));
    await updateCampaignFile(SLUG, 'world.md', md => `${md ?? ''}\n## History\nOld wars.\n`);
    await updateWorldMeta(SLUG, meta => { delete meta.seal; }); // the gates opening is play
    await outsideMirror(() => appendChatLog(SLUG, { text: 'The gates open.', senderName: 'System', timestamp: 1 }));
  });

  // Play, outside the run, while generation waits.
  await paused;
  await appendChatLog(SLUG, { text: 'I walk to the gate.', senderName: 'Aria', timestamp: 2 });
  await updateWorldMap(SLUG, m => { m.groupHexes.red = { q: 3, r: -1 }; });
  await updateCampaignFile(SLUG, 'world.md', md => `${md ?? ''}\nPLAY NOTE\n`);
  await upsertQuests(SLUG, [{ id: 'lost-ring', name: 'Lost Ring', description: 'Find it.', status: 'open', log: [{ date: '2026-10-01', text: 'Aria took it on' }], addedAt: '2026-10-01' }]);
  await updateWorldMeta(SLUG, meta => { meta.gamePassword = 'secret'; });
  resumeGeneration();
  await generation;

  // The game has everything.
  const game = (await readWorldMap(SLUG))!;
  assert.deepStrictEqual(game.groupHexes.red, { q: 3, r: -1 }, 'the party moved in the game');
  assert.ok(game.locations['inn'], 'generation\'s place is in the game');
  assert.ok((await readCampaignFile(SLUG, 'world.md'))!.includes('PLAY NOTE') && (await readCampaignFile(SLUG, 'world.md'))!.includes('Old wars.'));

  // The saved adventure has only generation.
  assert.ok(await getTextStore().exists(path.join(SAVED_ADVENTURES_DIR, adventure, 'entities', 'npc', 'keeper')), 'entity written to the saved adventure');
  const savedMap = JSON.parse((await saved('map.json'))!) as WorldMapState;
  assert.deepStrictEqual(savedMap.groupHexes.red, { q: 0, r: 0 }, 'the party\'s move never reached the saved map');
  assert.ok(savedMap.locations['inn'], 'generation\'s map change applied to the saved map');
  const savedWorld = (await saved('world.md'))!;
  assert.ok(savedWorld.includes('Old wars.') && !savedWorld.includes('PLAY NOTE'), `world.md: generation's append only:\n${savedWorld}`);
  assert.strictEqual(await saved('chat.json'), null, 'no chat in the saved adventure');
  const quest = (await getTextStore().list(path.join(SAVED_ADVENTURES_DIR, adventure, 'quests', 'open'))).length;
  assert.strictEqual(quest, 0, 'the quest taken on in play stays undiscovered in the saved adventure');
  const savedMeta = JSON.parse((await saved('world.json'))!) as { gamePassword?: string; seal?: unknown };
  assert.ok(!savedMeta.gamePassword && savedMeta.seal, 'world.json changes after creation stay out (password, the seal lifting)');

  await finishSavedAdventure(adventure);
  const meta = (await loadSavedAdventureMeta(adventure))!;
  assert.strictEqual(meta.building, undefined, 'finished');
  assert.strictEqual(meta.name, 'Mirror World', 'named after its game');
  assert.strictEqual(meta.entityCount.npc, 1);

  await copyAdventureToCampaign(adventure, COPY, 'Fresh Copy');
  const copy = (await getWorldMeta(COPY))!;
  assert.ok(!copy.seal && !copy.savedAdventure, 'a game made from it is its own, unsealed');
  assert.deepStrictEqual((await readWorldMap(COPY))!.groupHexes.red, { q: 0, r: 0 }, 'and starts where generation left the party');

  console.log('mirror selfcheck passed');
} finally {
  await Promise.all([deleteCampaign(SLUG), deleteCampaign(COPY), deleteSavedAdventure(adventure)]);
}
