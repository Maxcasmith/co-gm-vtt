// End-to-end check for a missive, from nothing to paid — no LLM:
//   LLM_STUB=1 npx tsx src/missives.integration.selfcheck.ts   (from packages/api)
// Writes a throwaway campaign and deletes it afterwards, pass or fail.
//
// Covers: a town with no board gets one on the first read; a read of a bare board has the Playing VDM write its notices; MISSIVE_TAKE
// makes an open quest, the poster and their address (hidden in the town, even after walking in again),
// takes the notice down and has the Planning VDM flesh the poster out; RUMOR lights the address;
// QUEST_REWARD haggles; QUEST_RESOLVE pays the coin split over the party, once; a stale board clears.
import assert from 'node:assert';
import type { Character } from 'shared';
import { isVisibleLocation } from 'shared';
import { LLM_STUB } from './providers/stub.ts';
import { deleteCampaign, emptyManifest, getCharacter, readEntity, readManifest, readQuest, readQuestline, readWorldMap, updateWorldMap, upsertQuests, writeCharacter, writeManifest, writeWorldMap, writeEntityPart } from './storage.ts';
import { questLogUpdate } from './quests/questLog.ts';
import { applyEffects } from './effects.ts';
import { processVdmResponse } from './tag-processor.ts';
import { stubAdapter } from './providers/stub.ts';
import { addPlacesInside, buildWorldMap, travelTo } from './worldMap.ts';
import { BOARD_TTL_SECS, expireBoard, healBoards, parseBoard, pinnedBoard, readBoard, renderBoard, stockBoard } from './missives.ts';
import { buildEntitySummaries } from './session-processor/index.ts';

if (!LLM_STUB) throw new Error('run with LLM_STUB=1 — this check must never call a real model');

const SLUG = '__selfcheck-missives__';
const NOW = 50400;
const character = (name: string) => ({
  id: `fixture-${name.toLowerCase()}`, campaignId: SLUG, name, species: 'Human', background: 'Soldier', class: 'Fighter', level: 3,
  stats: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, skillProficiencies: [], password: 'x', portraitPath: '', tokenPath: '',
  createdAt: new Date().toISOString(), currentHp: 30, maxHp: 30, xp: 0, inventory: [],
}) as unknown as Character;

const turn = async (text: string) => applyEffects(SLUG, (await processVdmResponse(text, stubAdapter)).effects, 'all');
const board = async () => parseBoard(await readEntity(SLUG, 'location', 'the-hope-and-anchor', ['missive-board']));
async function waitFor(what: string, pred: () => Promise<boolean>): Promise<void> {
  for (const until = Date.now() + 5000; !(await pred());) {
    if (Date.now() > until) throw new Error(`timed out waiting for: ${what}`);
    await new Promise(r => setTimeout(r, 50));
  }
}

async function main(): Promise<void> {
  if (process.env.VERBOSE !== '1') console.log = () => {};
  await deleteCampaign(SLUG);
  const map = buildWorldMap('missive-seed', [{ slug: 'coast', name: 'Coast', grid: { col: 1, row: 1 }, places: [{ slug: 'saundersfoot', name: 'Saundersfoot', kind: 'settlement', hint: 'heart' }] }], 'saundersfoot', NOW);
  addPlacesInside(map, 'saundersfoot', [{ slug: 'the-smithy', name: 'The Smithy' }, { slug: 'the-hope-and-anchor', name: 'The Hope and Anchor' }]);
  await writeWorldMap(SLUG, map);
  await writeEntityPart(SLUG, 'location', 'the-smithy', 'profile', '# The Smithy\n\n## DM Notes\n**Kind:** forge | **In:** [[saundersfoot]]\n');
  await writeEntityPart(SLUG, 'location', 'the-hope-and-anchor', 'profile', '# The Hope and Anchor\n\n## DM Notes\n**Kind:** tavern | **In:** [[saundersfoot]]\n');
  await writeManifest(SLUG, { ...emptyManifest(), worldTimeSecs: NOW, currentLocation: 'the-hope-and-anchor' });
  for (const n of ['Aria', 'Bex']) await writeCharacter(SLUG, `fixture-${n.toLowerCase()}`, character(n));

  // Read: the board goes up in the tavern (no board yet — the Kind fallback picks it over the forge).
  const view = await readBoard(SLUG, null, NOW);
  assert.deepStrictEqual((await board()).missives.map(m => m.poster), ['Jane Bloggs', 'Old Tam'], 'notices written and pinned in the tavern');
  assert.deepStrictEqual(view, { place: 'The Hope and Anchor', missives: [
    { poster: 'Jane Bloggs', address: '1 Copperdale Court Road', reward: '10sp', title: 'HELP WANTED', body: 'A thief stole my family heirloom.' },
    { poster: 'Old Tam', address: 'The Smithy', reward: 'a favour', title: 'Notice', body: 'Rats. Big ones.' },
  ] }, 'the reader is shown them, headline, notice and signature');
  assert.deepStrictEqual((await readBoard(SLUG, null, NOW))?.missives.length, 2, 'a second read shows the same notices');
  assert.strictEqual(await readEntity(SLUG, 'location', 'the-smithy', ['missive-board']), null, 'one board per town');
  const dmSees = await buildEntitySummaries(SLUG);
  assert.ok(dmSees.includes('### Missive board\nIn Saundersfoot: at The Hope and Anchor.'), 'the DM knows where the board hangs');
  assert.ok(dmSees.includes('Jane Bloggs · 1 Copperdale Court Road'), 'and, standing there, what\'s on it');

  // Interest: quest, poster, hidden address.
  await turn('You tear it down.[[MISSIVE_TAKE:Jane Bloggs|the-stolen-heirloom|The Stolen Heirloom]]');
  const quest = await readQuest(SLUG, 'the-stolen-heirloom');
  assert.strictEqual(quest?.status, 'open', 'quest is open');
  assert.strictEqual(quest.relatedNpc, 'jane-bloggs');
  assert.strictEqual(quest.relatedLocation, '1-copperdale-court-road');
  assert.deepStrictEqual((await readQuestline(SLUG, quest.questlineId))?.reward, { text: '10sp', coin: { denom: 'silver', amount: 10 } }, 'the notice\'s reward is what its questline pays');
  assert.deepStrictEqual((await board()).missives.map(m => m.poster), ['Old Tam'], 'the taken notice comes down');
  assert.deepStrictEqual((await pinnedBoard(SLUG, null))?.missives.map(m => m.poster), ['Old Tam'], "and off the board overlay's refresh");
  let addr = (await readWorldMap(SLUG))!.locations['1-copperdale-court-road']!;
  assert.ok(addr.parent === 'saundersfoot' && addr.concealed && !isVisibleLocation(addr), 'address is in town, hidden');
  await updateWorldMap(SLUG, m => { travelTo(m, 'red', 'saundersfoot', NOW); });
  assert.ok(!isVisibleLocation((await readWorldMap(SLUG))!.locations['1-copperdale-court-road']!), 'walking into town doesn\'t light it');
  await waitFor('the Planning VDM fleshes out the poster', async () => !!(await readEntity(SLUG, 'npc', 'jane-bloggs', ['background'])));
  assert.ok((await readEntity(SLUG, 'npc', 'jane-bloggs', ['background']))!.includes('stub truth'), 'truth behind the missive, DM-only');
  await waitFor('address described', async () => !!(await readEntity(SLUG, 'location', '1-copperdale-court-road'))?.includes('A narrow house.'));
  assert.ok((await readEntity(SLUG, 'location', '1-copperdale-court-road'))!.includes('[[jane-bloggs]]'), 'poster lives there');

  // Taking a notice for a place already on the map reuses it.
  await turn('[[MISSIVE_TAKE:Old Tam|big-rats|Big Rats]]');
  assert.strictEqual((await readQuest(SLUG, 'big-rats'))?.relatedLocation, 'the-smithy', 'existing place reused');
  assert.ok(!(await readWorldMap(SLUG))!.locations['the-smithy']!.concealed, 'an existing place isn\'t hidden');
  assert.strictEqual(await readQuest(SLUG, 'ghost'), null);
  await turn('[[MISSIVE_TAKE:Nobody|ghost|Ghost]]');
  assert.strictEqual(await readQuest(SLUG, 'ghost'), null, 'no notice, no quest');

  // A cover notice: the quest is the real job, but players see the notice — no goals, nothing of the real job — until
  // its giver says it (QUEST_REVEAL). Ending it shows what it really was.
  const covered = { postedAt: NOW, missives: [
    { poster: 'Mo Reed', address: 'The Smithy', reward: '5gp', text: 'NOISES — Something knocks under my floor at night.', real: 'Get my brother out of the cellar before the watch finds him.' },
    { poster: 'Ida Fenn', address: 'The Smithy', reward: '2gp', text: 'LOST — My dog ran off.', real: 'Find the letter the dog carried.' },
  ] };
  assert.deepStrictEqual(parseBoard(renderBoard(covered)), covered, 'a cover round-trips');
  await writeEntityPart(SLUG, 'location', 'the-hope-and-anchor', 'missive-board', renderBoard(covered));
  assert.ok(!JSON.stringify(await pinnedBoard(SLUG, null)).includes('brother'), 'the board overlay never carries the real job');
  await turn('[[MISSIVE_TAKE:Mo Reed|mo-reed-notice|Mo Reed notice]][[MISSIVE_TAKE:Ida Fenn|ida-fenn-notice|Ida Fenn notice]]');
  const mo = await readQuest(SLUG, 'mo-reed-notice');
  assert.deepStrictEqual([mo?.description, mo?.posted], ['Get my brother out of the cellar before the watch finds him.', 'NOISES — Something knocks under my floor at night.'], 'planned as the real job, posted as the notice');
  await upsertQuests(SLUG, [{ ...mo!, goals: [{ id: 'g1', text: 'The brother is out.', status: 'open' }] }]);
  const seen = (await questLogUpdate(SLUG)).quests.find(q => q.id === 'mo-reed-notice')!;
  assert.deepStrictEqual([seen.description, seen.goals, 'posted' in seen], ['NOISES — Something knocks under my floor at night.', [], false], 'players see a normal-looking quest: the notice, no goals');
  assert.ok((await buildEntitySummaries(SLUG)).includes('Posted as: "NOISES — Something knocks under my floor at night." The real job'), 'the DM sees both');
  await turn('He lowers his voice.[[QUEST_REVEAL:mo-reed-notice]]');
  const told = (await questLogUpdate(SLUG)).quests.find(q => q.id === 'mo-reed-notice')!;
  assert.deepStrictEqual([told.description, told.goals.length, told.log.at(-1)?.text], ['Get my brother out of the cellar before the watch finds him.', 1, 'What they really need: Get my brother out of the cellar before the watch finds him.'], 'revealed: the same quest, now the real job');
  await turn('[[QUEST_RESOLVE:ida-fenn-notice]]');
  assert.strictEqual((await readQuest(SLUG, 'ida-fenn-notice'))?.posted, undefined, 'an ended quest is revealed');

  // A notice posting a town quest as it is opens that quest: nothing new is made.
  await upsertQuests(SLUG, [{ id: 'the-drowned-bell', name: 'The Drowned Bell', description: 'Raise the bell from the harbour.', status: 'undiscovered', log: [], addedAt: '2026-11-21', relatedNpc: 'old-tam', relatedLocation: 'the-smithy' }]);
  await writeEntityPart(SLUG, 'location', 'the-hope-and-anchor', 'missive-board', renderBoard({ postedAt: NOW, missives: [{ poster: 'Old Tam', address: 'The Smithy', reward: '3gp', text: 'BELL — Help me raise it.', quest: 'the-drowned-bell' }] }));
  await turn('[[MISSIVE_TAKE:Old Tam|old-tam-notice|Old Tam notice]]');
  assert.deepStrictEqual([(await readQuest(SLUG, 'the-drowned-bell'))?.status, await readQuest(SLUG, 'old-tam-notice')], ['open', null], 'the town quest opens; no second quest');
  // Its notice still up after the job was taken in talk: taking it is the job already open, never a copy of it (veyr-c3
  // 2026-11-24: "Mara Doss's notice" beside her Defend the Shelter Claim, the same words twice in the log).
  await writeEntityPart(SLUG, 'location', 'the-hope-and-anchor', 'missive-board', renderBoard({ postedAt: NOW, missives: [{ poster: 'Old Tam', address: 'The Smithy', reward: '3gp', text: 'BELL — Help me raise it.', quest: 'the-drowned-bell' }] }));
  await turn('[[MISSIVE_TAKE:Old Tam|old-tam-notice|Old Tam notice]]');
  assert.deepStrictEqual([(await readQuest(SLUG, 'the-drowned-bell'))?.status, await readQuest(SLUG, 'old-tam-notice')], ['open', null], 'already open: no second quest');

  // Asking around lights it.
  await turn('"Copperdale Court? Behind the chandler\'s."[[RUMOR:1 Copperdale Court Road]]');
  addr = (await readWorldMap(SLUG))!.locations['1-copperdale-court-road']!;
  assert.ok(isVisibleLocation(addr), 'told where it is: lit');

  // Haggle, done, handed in to the poster: paid once (docs/QUESTLINES.md — the hand-in pays, not the quest's end).
  await turn('"Fine, fifteen."[[QUEST_REWARD:the-stolen-heirloom|15sp]]');
  await turn('You find it in the pawnshop.[[QUEST_RESOLVE:the-stolen-heirloom]]');
  const lineId = (await readQuest(SLUG, 'the-stolen-heirloom'))!.questlineId;
  for (const until = Date.now() + 5000; (await readQuestline(SLUG, lineId))?.status !== 'complete';) {
    if (Date.now() > until) throw new Error('timed out waiting for the job to be done');
    await new Promise(r => setTimeout(r, 50));
  }
  const m = (await readManifest(SLUG))!;
  await writeManifest(SLUG, { ...m, npcs: [...m.npcs, 'jane-bloggs'] });
  await turn('She weeps with joy.[[QUEST_HANDIN:the-stolen-heirloom]]');
  await turn('[[QUEST_HANDIN:the-stolen-heirloom]]');
  const [aria, bex] = await Promise.all([getCharacter(SLUG, 'fixture-aria'), getCharacter(SLUG, 'fixture-bex')]);
  assert.deepStrictEqual([aria?.silver, bex?.silver], [8, 7], 'haggled reward split, remainder to the first, paid once');
  assert.strictEqual((await readQuestline(SLUG, lineId))?.reward?.paid, true);

  // A game day after the first notices went up, the board is cleared for fresh ones.
  await writeEntityPart(SLUG, 'location', 'the-hope-and-anchor', 'missive-board', renderBoard({ postedAt: NOW, missives: [{ poster: 'Wren', address: 'The Smithy', reward: '5gp', text: 'Lost cat.' }] }));
  await expireBoard(SLUG, 'the-hope-and-anchor', NOW + BOARD_TTL_SECS - 1);
  assert.strictEqual((await board()).missives.length, 1, 'not yet');
  await expireBoard(SLUG, 'the-hope-and-anchor', NOW + BOARD_TTL_SECS);
  assert.deepStrictEqual(await board(), { postedAt: null, missives: [] }, 'stale board cleared');
  // A bare board stored in an older shape is rewritten before the DM reads it — never "Nothing posted".
  await writeEntityPart(SLUG, 'location', 'the-hope-and-anchor', 'missive-board', '## Missive Board\nA missive board hangs here — mention it among what\'s here when describing the place.\n(Nothing posted — on a read, improvise fresh notices.)\n');
  await expireBoard(SLUG, 'the-hope-and-anchor', NOW);
  const healed = (await readEntity(SLUG, 'location', 'the-hope-and-anchor', ['missive-board'])) ?? '';
  assert.ok(healed.includes('Covered in notices') && !healed.includes('Nothing posted'), 'an old bare board reads as covered');
  await writeEntityPart(SLUG, 'location', 'the-hope-and-anchor', 'missive-board', '## Missive Board\nA missive board hangs here.\n(Nothing posted — on a read, improvise fresh notices.)\n');
  await healBoards(SLUG);
  assert.ok(((await readEntity(SLUG, 'location', 'the-hope-and-anchor', ['missive-board'])) ?? '').includes('Covered in notices'), 'healed at session start too');

  // In town, a bare board is stocked in the background — once, however many ask at the same time; a ready one needs nothing.
  const town = (await readWorldMap(SLUG))!;
  const [a, b] = await Promise.all([1, 2].map(() => stockBoard(SLUG, town, 'saundersfoot', 'the-hope-and-anchor', NOW + BOARD_TTL_SECS)));
  assert.ok(a && a === b, 'one write, shared');
  await a!.done;
  assert.strictEqual((await board()).missives.length, 2, 'stocked');
  assert.strictEqual(await stockBoard(SLUG, town, 'saundersfoot', 'the-hope-and-anchor', NOW + BOARD_TTL_SECS), null, 'ready: nothing to do');
}

main()
  .then(() => { console.info('missives integration selfcheck passed'); })
  .catch(err => { console.info(err); process.exitCode = 1; })
  .finally(async () => { await deleteCampaign(SLUG); process.exit(); });
