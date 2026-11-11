// Regression check for the storage layer's public API (storage.ts, compendium/storage.ts,
// adventures/storage.ts). Run with `tsx src/storage.selfcheck.ts` from packages/api. Exercises
// whatever backend STORAGE_TEXT_BACKEND/STORAGE_MEDIA_BACKEND currently select (default: local) —
// same assertions, same fixtures, regardless of which backend is under test.
import path from 'path';
import type { Character, WorldMeta, ChatPayload, Quest, Dungeon, CompendiumMeta } from 'shared';
import {
  campaignDir, writeWorldMeta, getWorldMeta, listCampaigns,
  writeCharacter, getCharacter, listCharacters, updateCharacter,
  appendChatLog, readChatLog, writeCharacterImage, writeCampaignImage,
  saveMap, appendMapIndex, listMaps, saveDungeon, loadDungeons, clearDungeon,
  upsertQuests, readQuests, readQuest, listQuestIds, VISIBLE_QUEST_STATUSES, writeEntityPart, appendEntityNotes, updateEntityPart, readEntityMeta, updateEntityMeta, addEntityQuestId, readEntityQuestIds, readEntity, listEntitySlugs, deleteCampaign,
  getConfig, saveConfig, readPlotHooks, writePlotHooks,
} from './storage.ts';
import { getMediaStore, getTextStore } from './storage/index.ts';
import {
  saveCompendiumMeta, loadCompendiumMeta, saveCompendiumRaw, loadCompendiumRaw,
  copyCompendiumToCampaign, deleteCompendiumAdventure,
} from './compendium/storage.ts';
import {
  saveCampaignAsAdventure, loadSavedAdventureMeta, copyAdventureToCampaign,
  deleteSavedAdventure,
} from './adventures/storage.ts';

const SLUG = '__selfcheck-storage__';
const SLUG2 = '__selfcheck-storage-clone__';
const SLUG3 = '__selfcheck-storage-fromadv__';
const CHAR_ID = 'char-1';
const ADV_SLUG = '__selfcheck-storage-adv__';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function cleanup() {
  await Promise.all([SLUG, SLUG2, SLUG3].map(s => deleteCampaign(s)));
  await deleteSavedAdventure('fixture-saved-adventure');
  await deleteCompendiumAdventure(ADV_SLUG);
}

async function main() {
  await cleanup(); // idempotent: wipe any leftovers from a previous failed run before asserting fresh state

  // --- storage.ts: world meta + campaign listing ---
  const meta: WorldMeta = { id: SLUG, name: 'Selfcheck Campaign', campaignDir: SLUG, type: 'campaign' };
  await writeWorldMeta(SLUG, meta);
  const readMeta = await getWorldMeta(SLUG);
  assert(readMeta?.name === 'Selfcheck Campaign', 'world meta round-trip failed');
  const campaigns = await listCampaigns();
  assert(campaigns.some(c => c.id === SLUG), 'listCampaigns should include the fixture campaign');

  // --- characters ---
  const char: Character = {
    id: CHAR_ID, campaignId: SLUG, name: 'Fixture Hero', species: 'Human', background: 'Sage',
    class: 'Wizard', stats: { str: 10, dex: 12, con: 14, int: 16, wis: 10, cha: 8 },
    skillProficiencies: ['Arcana'], password: 'secret', portraitPath: 'portrait.jpg',
    tokenPath: 'token.jpg', createdAt: new Date().toISOString(),
  };
  await writeCharacter(SLUG, CHAR_ID, char);
  const readChar = await getCharacter(SLUG, CHAR_ID);
  assert(readChar?.name === 'Fixture Hero', 'character round-trip failed');
  const chars = await listCharacters(SLUG);
  assert(chars.length === 1 && chars[0]!.id === CHAR_ID, 'listCharacters should return the fixture character');

  const updated = await updateCharacter(SLUG, CHAR_ID, c => ({ ...c, name: 'Renamed Hero' }));
  assert(updated?.name === 'Renamed Hero', 'updateCharacter should apply the updater');
  const reread = await getCharacter(SLUG, CHAR_ID);
  assert(reread?.name === 'Renamed Hero', 'updateCharacter should persist the change');

  // --- chat log ---
  const chatMsg: ChatPayload = { text: 'Welcome', senderName: 'System', timestamp: Date.now() };
  await appendChatLog(SLUG, chatMsg);
  const log = await readChatLog(SLUG);
  assert(log.length === 1 && log[0]!.text === 'Welcome', 'chat log round-trip failed');

  // --- images (no getter in storage.ts — verify the write landed via the MediaStore directly) ---
  await writeCharacterImage(SLUG, CHAR_ID, 'portrait.jpg', Buffer.from('fake-jpg-bytes'));
  const portraitBytes = await getMediaStore().get(path.join(campaignDir(SLUG), 'party', CHAR_ID, 'portrait.jpg'));
  assert(portraitBytes?.toString() === 'fake-jpg-bytes', 'character image write failed');

  await writeCampaignImage(SLUG, 'banner.jpg', Buffer.from('banner-bytes'));
  const bannerBytes = await getMediaStore().get(path.join(campaignDir(SLUG), 'banner.jpg'));
  assert(bannerBytes?.toString() === 'banner-bytes', 'campaign image write failed');

  // --- maps ---
  await saveMap(SLUG, 'map-1', Buffer.from('map-bytes'));
  await appendMapIndex(SLUG, { id: 'map-1', name: 'Fixture Map' } as never);
  const maps = await listMaps(SLUG);
  assert(maps.some(m => m.id === 'map-1'), 'map index round-trip failed');

  // --- dungeon ---
  const dungeon: Dungeon = {
    id: 'd1', name: 'Fixture Dungeon', width: 2, height: 2,
    cells: [[1, 1], [1, 1]], rooms: [], tilesetSlug: 'none', entities: [],
  } as unknown as Dungeon;
  await saveDungeon(SLUG, dungeon);
  const loadedDungeon = (await loadDungeons(SLUG))[0] ?? null;
  assert(loadedDungeon?.id === 'd1', 'dungeon round-trip failed');
  await clearDungeon(SLUG, loadedDungeon!.id);
  assert((await loadDungeons(SLUG)).length === 0, 'clearDungeon should remove the dungeon file');

  // --- quests ---
  const quest = (id: string, status: Quest['status'], extra: Partial<Quest> = {}): Quest =>
    ({ id, name: id, description: '', status, log: [], addedAt: '2026-01-01', questlineId: `ql-${id}`, goals: [], ...extra });
  await upsertQuests(SLUG, [quest('q1', 'open'), quest('q2', 'undiscovered', { relatedNpc: 'fixture-npc', relatedLocation: 'fixture-inn' })]);
  assert((await readQuests(SLUG, VISIBLE_QUEST_STATUSES)).map(q => q.id).join() === 'q1', 'visible read must skip undiscovered');
  assert((await listQuestIds(SLUG, 'undiscovered')).join() === 'q2', 'undiscovered quest filed under its status');
  assert((await readEntityQuestIds(SLUG, 'location', 'fixture-inn')).join() === 'q2', 'new quest hooked onto its location');
  // A status change is a move: the file leaves its old folder.
  await upsertQuests(SLUG, [quest('q2', 'resolved')]);
  assert((await listQuestIds(SLUG, 'undiscovered')).length === 0, 'resolving must move the quest out of undiscovered');
  assert((await readQuest(SLUG, 'q2'))?.status === 'resolved', 'moved quest reads back resolved');

  // --- entities (storage.ts's own, campaign-scoped) ---
  await writeEntityPart(SLUG, 'npc', 'fixture-npc', 'profile', '# Fixture NPC\nA test entity.');
  const entityContent = await readEntity(SLUG, 'npc', 'fixture-npc');
  assert(entityContent?.includes('Fixture NPC'), 'entity round-trip failed');
  const entitySlugs = await listEntitySlugs(SLUG, 'npc');
  assert(entitySlugs.includes('fixture-npc'), 'listEntitySlugs should include the fixture entity');
  // Parts join in fixed order whatever order they were written in; notes append; parts filter.
  await appendEntityNotes(SLUG, 'npc', 'fixture-npc', 'Seen at the gate.', '## Observed');
  await appendEntityNotes(SLUG, 'npc', 'fixture-npc', 'Paid in silver.', '## Observed');
  await writeEntityPart(SLUG, 'npc', 'fixture-npc', 'current-state', '## Current State\nAsleep.');
  await writeEntityPart(SLUG, 'npc', 'fixture-npc', 'background', '## Background\nBorn in the hills.');
  const joined = (await readEntity(SLUG, 'npc', 'fixture-npc'))!;
  const order = ['Fixture NPC', 'Born in the hills', 'Asleep', '- Seen at the gate.\n- Paid in silver.'].map(t => joined.indexOf(t));
  assert(order.every((at, i) => at !== -1 && (i === 0 || at > order[i - 1]!)), `entity parts joined out of order:\n${joined}`);
  assert((await readEntity(SLUG, 'npc', 'fixture-npc', ['notes']))?.startsWith('## Observed'), 'parts filter should return only notes');
  await addEntityQuestId(SLUG, 'npc', 'fixture-npc', 'q1');
  await addEntityQuestId(SLUG, 'npc', 'fixture-npc', 'q1');
  assert((await readEntityQuestIds(SLUG, 'npc', 'fixture-npc')).filter(id => id === 'q1').length === 1, 'quest ids should dedupe');
  assert(!joined.includes('q1'), 'quest id list must not join into entity text');
  // interactions/relationships join after notes; updateEntityPart is a queued read-modify-write; meta.json stays out of the text.
  await Promise.all(['a', 'b'].map(l => updateEntityPart(SLUG, 'npc', 'fixture-npc', 'interactions', cur => `${cur}- ${l}\n`)));
  await writeEntityPart(SLUG, 'npc', 'fixture-npc', 'relationships', '- Tobin: 50');
  await updateEntityMeta(SLUG, 'npc', 'fixture-npc', m => { m.lastDigestAt = 7; });
  const withMem = (await readEntity(SLUG, 'npc', 'fixture-npc'))!;
  assert(withMem.indexOf('Paid in silver') < withMem.indexOf('- a') && withMem.includes('- b') && withMem.indexOf('- b') < withMem.indexOf('Tobin: 50'), `interactions/relationships out of order:\n${withMem}`);
  assert((await readEntityMeta(SLUG, 'npc', 'fixture-npc')).lastDigestAt === 7 && !withMem.includes('lastDigestAt'), 'meta round-trip, and never joined into text');

  // --- compendium/storage.ts ---
  const compMeta: CompendiumMeta = {
    slug: ADV_SLUG, name: 'Fixture Adventure', source: 'selfcheck',
    entityCount: { npc: 0, creature: 0, faction: 0, location: 0 },
  } as unknown as CompendiumMeta;
  await saveCompendiumMeta(ADV_SLUG, compMeta);
  const readCompMeta = await loadCompendiumMeta(ADV_SLUG);
  assert(readCompMeta?.name === 'Fixture Adventure', 'compendium meta round-trip failed');
  await saveCompendiumRaw(ADV_SLUG, '# Raw adventure text');
  const rawText = await loadCompendiumRaw(ADV_SLUG);
  assert(rawText?.includes('Raw adventure text'), 'compendium raw round-trip failed');

  await copyCompendiumToCampaign(ADV_SLUG, SLUG2, 'Cloned From Compendium');
  const clonedMeta = await getWorldMeta(SLUG2);
  assert(clonedMeta?.adventureSlug === ADV_SLUG, 'copyCompendiumToCampaign should stamp the source adventure slug');

  // --- adventures/storage.ts: save campaign as reusable template, then clone it back ---
  // A played-through dungeon in the current dungeons/<id>.json shape (not legacy dungeon.json):
  // its hidden loot must reset on save, its decorative prop must not.
  await saveDungeon(SLUG, {
    id: 'd2', name: 'Played Dungeon', width: 2, height: 2,
    cells: [[1, 1], [1, 1]], rooms: [], tilesetSlug: 'none',
    entities: [
      { id: 'e1', type: 'loot', hideDC: 15, discovered: true },
      { id: 'e2', type: 'object', discovered: true },
    ],
  } as unknown as Dungeon);

  await saveCampaignAsAdventure(SLUG, 'fixture-saved-adventure', 'Fixture Saved Adventure');
  const savedMeta = await loadSavedAdventureMeta('fixture-saved-adventure');
  assert(savedMeta?.name === 'Fixture Saved Adventure', 'saveCampaignAsAdventure/loadSavedAdventureMeta round-trip failed');
  assert(savedMeta?.hasDungeon === true, 'hasDungeon must see a dungeons/<id>.json dungeon, not just legacy dungeon.json');

  await copyAdventureToCampaign('fixture-saved-adventure', SLUG3, 'Cloned From Adventure');
  const clonedFromAdv = await getWorldMeta(SLUG3);
  assert(clonedFromAdv?.name === 'Cloned From Adventure', 'copyAdventureToCampaign should produce a working campaign clone');
  const clonedChars = await listCharacters(SLUG3);
  assert(clonedChars.length === 0, 'a saved-adventure template should strip the party — clone should start empty');

  const clonedEntities = (await loadDungeons(SLUG3)).find(d => d.id === 'd2')?.entities ?? [];
  assert(clonedEntities.find(e => e.id === 'e1')?.discovered === false, 'hidden loot must reset to undiscovered in a saved template');
  assert(clonedEntities.find(e => e.id === 'e2')?.discovered === true, 'a decorative prop must stay discovered — resetting it hides the furniture');

  await deleteSavedAdventure('fixture-saved-adventure');
  assert((await loadSavedAdventureMeta('fixture-saved-adventure')) === null, 'deleteSavedAdventure should remove the template');

  await deleteCompendiumAdventure(ADV_SLUG);

  // --- global singletons: config.json, plot-hooks.json — read-modify-restore, never clobber real data ---
  // Restore the raw file, not getConfig()'s view — under LLM_STUB/saas that view has the API keys
  // blanked, so saving it back wiped the real keys.
  const rawConfig = await getTextStore().get('config.json');
  try {
    await saveConfig({ ...await getConfig(), adminPassword: '__selfcheck-marker__' });
    assert((await getConfig()).adminPassword === '__selfcheck-marker__', 'config round-trip failed');
  } finally {
    if (rawConfig === null) await getTextStore().delete('config.json');
    else await getTextStore().put('config.json', rawConfig);
  }

  const originalHooks = await readPlotHooks();
  const fixtureHook = { id: '__selfcheck-hook__', rawText: 'x', title: 'x', tags: [], structuralRequirements: [], beats: [], createdAt: new Date().toISOString(), usedIn: [] } as never;
  await writePlotHooks([...originalHooks, fixtureHook]);
  assert((await readPlotHooks()).some(h => h.id === '__selfcheck-hook__'), 'plot hooks round-trip failed');
  await writePlotHooks(originalHooks);
  assert((await readPlotHooks()).length === originalHooks.length, 'plot hooks restore failed');
}

main()
  .then(() => console.log('storage selfcheck: OK — storage.ts, compendium/storage.ts, adventures/storage.ts round-trips all behave.'))
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(cleanup)
  // A live mysql2 pool keeps its sockets open (correct for a long-lived server), which would
  // otherwise leave this one-off script hanging forever instead of exiting after the run.
  .finally(() => process.exit(process.exitCode ?? 0));
