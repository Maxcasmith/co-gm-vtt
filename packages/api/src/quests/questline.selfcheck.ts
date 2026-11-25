// The questline model end to end on real storage, the checker's model scripted (docs/QUESTLINES.md §3 — one block per
// case): what a quest resolving or failing does to its questline, the hand-in, and every rule the engine holds the
// checker to. The quest tags go through the real pipeline (QUEST_RESOLVE, QUEST_FAIL, QUEST_HANDIN); the checker is then
// run with a scripted model (the pipeline's own run, on the stub model, writes nothing).
//   LLM_STUB=1 npx tsx src/quests/questline.selfcheck.ts   (from packages/api)
import assert from 'node:assert';
import type { Character, Questline } from 'shared';
import { LLM_STUB, stubAdapter } from '@/providers/stub.ts';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { deleteCampaign, emptyManifest, getCharacter, readQuest, readQuests, readQuestline, upsertQuestlines, upsertQuests, writeCharacter, writeEntityPart, writeManifest } from '@/storage.ts';
import { applyEffects } from '@/effects.ts';
import { processVdmResponse } from '@/tag-processor.ts';
import { checkVerdict, partOfPlace, runChecker } from './checker.ts';
import { resolveByHand, resolverHere } from './progress.ts';
import { handInFromAsk, onlyAsks, rewardFromSpeech } from './effects.ts';
import { questLogUpdate } from './questLog.ts';

// A site named after part of the quest's place, or a place beside it in town, is that place — not a new world site.
const townMap = { locations: {
  bellcross: { name: 'Bellcross' }, 'the-weigh-house': { name: 'The Weigh House', parent: 'bellcross' }, 'the-split-bell': { name: 'The Split Bell', parent: 'bellcross' },
} } as unknown as Parameters<typeof partOfPlace>[0];
assert.strictEqual(partOfPlace(townMap, 'Weigh House yard', 'the-weigh-house'), 'the-weigh-house');
assert.strictEqual(partOfPlace(townMap, 'The cellar under the Split Bell', 'the-weigh-house'), 'the-split-bell', 'a place beside it in town');
assert.strictEqual(partOfPlace(townMap, 'Bellcross Old Mill', 'the-weigh-house'), undefined, 'never the town itself');
assert.strictEqual(partOfPlace(townMap, 'The Weighbridge', 'the-weigh-house'), undefined, 'whole words only');

if (!LLM_STUB) throw new Error('run with LLM_STUB=1 — this check must never call a real model');

const SLUG = '__selfcheck-questlines-flow__';
const today = '2026-11-09';
const character = (name: string) => ({
  id: `fixture-${name.toLowerCase()}`, campaignId: SLUG, name, species: 'Human', background: 'Soldier', class: 'Fighter', level: 3,
  stats: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, skillProficiencies: [], password: 'x', portraitPath: '', tokenPath: '',
  createdAt: new Date().toISOString(), currentHp: 30, maxHp: 30, xp: 0, inventory: [], gold: 0,
}) as unknown as Character;
const turn = async (text: string) => applyEffects(SLUG, (await processVdmResponse(text, stubAdapter)).effects, 'all');
/** A model that gives these answers in turn — the prompts it was given kept. */
function scripted(...answers: unknown[]) {
  const asked: string[] = [];
  const reply = (p: string) => { asked.push(p); return JSON.stringify(answers.shift() ?? null); };
  const a: StoryProviderAdapter = { complete: async p => reply(p), stream: async (p, on) => { const r = reply(p); on(r); return r; }, chat: async () => 'null', validateKey: async () => true };
  return { a, asked };
}

/** A questline under way with one open quest — the shape every case starts from. */
async function questline(id: string, name: string, goals: string[], quest: { id: string; name: string; goals: string[] }, extra: Partial<Questline> = {}): Promise<void> {
  await upsertQuestlines(SLUG, [{
    id, name, status: 'active', goals: goals.map((text, i) => ({ id: `lg${i + 1}`, text, status: 'open' })), questIds: [quest.id], source: 'generated',
    resolver: { kind: 'npc', id: 'reeve-maud' }, reward: { text: '20 gold', coin: { denom: 'gold', amount: 20 } }, canPay: { denom: 'gold', amount: 30 }, ...extra,
  }]);
  await upsertQuests(SLUG, [{ id: quest.id, name: quest.name, description: `${quest.name}.`, status: 'open', log: [], addedAt: today, questlineId: id, relatedNpc: 'reeve-maud', goals: quest.goals.map((text, i) => ({ id: `g${i + 1}`, text, status: 'open' })) }]);
}
const line = async (id: string) => (await readQuestline(SLUG, id))!;

async function main(): Promise<void> {
  if (process.env.VERBOSE !== '1') console.log = () => {};
  await deleteCampaign(SLUG);
  await writeEntityPart(SLUG, 'npc', 'reeve-maud', 'profile', '# Reeve Maud\n\nThe village reeve.\n');
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'the-plough', npcs: ['reeve-maud'] });
  for (const n of ['Aria', 'Bex']) await writeCharacter(SLUG, `fixture-${n.toLowerCase()}`, character(n));

  // ── The engine's rules for the checker's answer ──
  const lineGoals = [{ id: 'lg1', text: 'The vampire is destroyed', status: 'open' as const }];
  const questGoals = [{ id: 'g1', text: 'The vampire\'s lair is known', status: 'open' as const }];
  const rules = { lineGoals, questGoals, choices: [], earlier: ['Find the lair'], atCap: false, heroes: ['Aria', 'Bex'] };
  assert.match(checkVerdict({ goals: [{ id: 'lg1', status: 'open' }, { id: 'g1', status: 'met', evidence: 'x' }] }, rules) as string, /write "next"/, 'a goal still open needs a next quest');
  assert.match(checkVerdict({ goals: [{ id: 'lg1', status: 'met' }, { id: 'g1', status: 'met', evidence: 'x' }] }, rules) as string, /quote what happened/, 'met or blocked needs its evidence');
  assert.match(checkVerdict({ goals: [{ id: 'g1', status: 'met', evidence: 'x' }] }, rules) as string, /"lg1" needs a status/, 'every goal is decided');
  assert.match(checkVerdict({ goals: [{ id: 'lg1', status: 'open' }, { id: 'g1', status: 'met', evidence: 'x' }], next: { name: 'Find the Lair', description: 'd', goals: ['The lair is known'] } }, rules) as string, /already had/, 'the next quest is never one it already had');
  assert.match(checkVerdict({ goals: [{ id: 'lg1', status: 'open' }, { id: 'g1', status: 'met', evidence: 'x' }], next: { name: 'Slay it', description: 'd', goals: ['The party slays the vampire'] } }, rules) as string, /names who does it/, 'the next quest\'s goals are held to the same rules');
  assert.match(checkVerdict({ goals: [{ id: 'lg1', status: 'open' }, { id: 'g1', status: 'met', evidence: 'x' }] }, { ...rules, atCap: true }) as string, /last quest/, 'at the cap, every goal must be settled');
  const lost = checkVerdict({ goals: [{ id: 'lg1', status: 'blocked', evidence: 'it fled over the sea for good' }, { id: 'g1', status: 'open' }], next: { name: 'x', description: 'y', goals: ['z'] }, fallout: { name: 'F', description: 'D' } }, rules);
  assert.ok(typeof lost !== 'string' && !lost.next && lost.fallout?.name === 'F', 'blocked: no next quest, whatever the model wrote — its fallout kept');

  // ── Case 1: "Find the lair" done, the vampire still out there → the next quest, from play ──
  await questline('ql-vampire', 'Rid the town of the vampire', ['The vampire is destroyed'], { id: 'find-the-lair', name: 'Find the Lair', goals: ['The vampire\'s lair is known'] });
  await turn('The old map shows the crypt.[[QUEST_UPDATE:find-the-lair|The map marks the crypt under the chapel.]][[QUEST_RESOLVE:find-the-lair]]');
  assert.strictEqual((await readQuest(SLUG, 'find-the-lair'))?.status, 'resolved', 'case 1: the quest is done');
  const xp = (await getCharacter(SLUG, 'fixture-aria'))?.xp ?? 0;
  assert.ok(xp > 0, 'XP for a quest done, even before the questline is');
  const c1 = scripted({ goals: [{ id: 'lg1', status: 'open' }, { id: 'g1', status: 'met', evidence: 'The map marks the crypt under the chapel.' }], next: { name: 'Destroy the Vampire', description: 'Go down into the crypt and end it.', goals: ['The vampire is destroyed'] } });
  await runChecker(SLUG, 'find-the-lair', { failed: false, how: 'The map marks the crypt under the chapel.' }, c1.a);
  assert.ok(c1.asked[0]!.includes('The map marks the crypt') && c1.asked[0]!.includes('[lg1] The vampire is destroyed'), 'the checker reads how it went, and the goals');
  const v1 = await line('ql-vampire');
  assert.deepStrictEqual([v1.status, v1.questIds], ['active', ['find-the-lair', 'destroy-the-vampire']], 'still under way, one quest more');
  const next = await readQuest(SLUG, 'destroy-the-vampire');
  assert.deepStrictEqual([next?.status, next?.questlineId, next?.goals[0]?.text, next?.relatedNpc], ['open', 'ql-vampire', 'The vampire is destroyed', 'reeve-maud'], 'the next quest opens at once, in the same questline, from the same giver');
  assert.strictEqual((await readQuest(SLUG, 'find-the-lair'))?.goals[0]?.status, 'met', 'and the done quest\'s goal is marked');

  // ── Case 4: "Destroy the vampire" fails — they fled, it lives → a replacement towards the same goal ──
  await turn('You flee up the stairs.[[QUEST_FAIL:destroy-the-vampire|They fled the crypt; the vampire lives.]]');
  assert.strictEqual((await readQuest(SLUG, 'destroy-the-vampire'))?.status, 'failed', 'case 4: failed');
  assert.strictEqual((await getCharacter(SLUG, 'fixture-aria'))?.xp, xp, 'no XP for a failed quest');
  const c4 = scripted({ goals: [{ id: 'lg1', status: 'open' }, { id: 'g1', status: 'open' }], next: { name: 'A Weapon That Bites', description: 'Find something that can hurt it.', goals: ['The party holds a weapon that can wound the vampire'] } },
    { goals: [{ id: 'lg1', status: 'open' }, { id: 'g1', status: 'open' }], next: { name: 'A Weapon That Bites', description: 'Find something that can hurt it.', goals: ['A weapon that can wound the vampire is found'] } });
  await runChecker(SLUG, 'destroy-the-vampire', { failed: true, how: 'They fled the crypt; the vampire lives.' }, c4.a);
  assert.ok(c4.asked[1]!.includes('names who does it'), 'a bad goal is sent back with its gap');
  assert.ok(c4.asked[0]!.includes('It failed: They fled the crypt'), 'the checker is told it failed');
  const v4 = await line('ql-vampire');
  assert.deepStrictEqual([v4.status, v4.goals[0]?.status, v4.questIds.length], ['active', 'open', 3], 'the goal still stands; a replacement joins');
  assert.strictEqual((await readQuest(SLUG, 'a-weapon-that-bites'))?.status, 'open', 'and opens');

  // ── Case 5: a rival hunter destroys it while the party is elsewhere → met, however it came about ──
  await turn('[[QUEST_RESOLVE:a-weapon-that-bites]]');
  await runChecker(SLUG, 'a-weapon-that-bites', { failed: false, how: 'News: a rival hunter staked the vampire at dawn.' }, scripted({ goals: [{ id: 'lg1', status: 'met', evidence: 'A rival hunter staked it at dawn.' }, { id: 'g1', status: 'met', evidence: 'They found the silver blade.' }] }).a);
  const v5 = await line('ql-vampire');
  assert.deepStrictEqual([v5.status, v5.goals[0]?.status, v5.goals[0]?.evidence], ['complete', 'met', 'A rival hunter staked it at dawn.'], 'case 5 (and 2): every goal met is complete');
  assert.strictEqual(v5.questIds.length, 3, 'no next quest once it is complete');

  // ── Case 3: handed in to the reeve → resolved, paid once; and never from across the map ──
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'the-road', npcs: [] });
  await turn('[[QUEST_HANDIN:ql-vampire]]');
  assert.strictEqual((await line('ql-vampire')).status, 'complete', 'the reeve isn\'t here: nothing is paid');
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'the-plough', npcs: ['reeve-maud'] });
  await turn('Reeve Maud counts out the coin.[[QUEST_HANDIN:a-weapon-that-bites]][[CURRENCY_ADD:Aria:10:gold]]'); // the narrator's own tag for the same coin isn't a second payment
  const v3 = await line('ql-vampire');
  assert.deepStrictEqual([v3.status, v3.reward?.paid], ['resolved', true], 'case 3: handed in (by any of its quests\' ids), resolved');
  const [aria, bex] = await Promise.all([getCharacter(SLUG, 'fixture-aria'), getCharacter(SLUG, 'fixture-bex')]);
  assert.deepStrictEqual([aria?.gold, bex?.gold], [10, 10], 'the 20 gold, split');
  await turn('[[QUEST_HANDIN:ql-vampire]]');
  assert.strictEqual((await getCharacter(SLUG, 'fixture-aria'))?.gold, 10, 'never paid twice');

  // ── Case 6: the informant fled → the goal still stands, another way at it ──
  await questline('ql-thief', 'The stolen banner', ['The guild\'s banner hangs in the guildhall again'], { id: 'ask-the-fence', name: 'Ask the Fence', goals: ['Who took the banner is known'] });
  await turn('[[QUEST_FAIL:ask-the-fence|The fence fled town before they could ask.]]');
  await runChecker(SLUG, 'ask-the-fence', { failed: true, how: 'The fence fled town.' }, scripted({ goals: [{ id: 'lg1', status: 'open' }, { id: 'g1', status: 'open' }], next: { name: 'The Fence\'s Trail', description: 'Follow the fence out of town.', goals: ['Where the fence went is known'] } }).a);
  assert.deepStrictEqual([(await line('ql-thief')).status, (await readQuest(SLUG, 'the-fence-s-trail'))?.status], ['active', 'open'], 'case 6: replaced, not lost');

  // ── Case 7: complete, then the resolver dies before the hand-in → stays complete, nothing lost ──
  await turn('[[QUEST_RESOLVE:the-fence-s-trail]]');
  await runChecker(SLUG, 'the-fence-s-trail', { failed: false, how: 'The banner is back on its hook.' }, scripted({ goals: [{ id: 'lg1', status: 'met', evidence: 'The banner is back on its hook.' }, { id: 'g1', status: 'met', evidence: 'They tracked him to the docks.' }] }).a);
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'the-plough', npcs: [] });
  await turn('[[QUEST_HANDIN:ql-thief]]');
  assert.strictEqual((await line('ql-thief')).status, 'complete', 'case 7: with nobody to pay, it stays complete — not lost');

  // ── Case 8: they killed her → blocked → lost, its fallout a hook for later ──
  await questline('ql-daughter', 'Bring the miller\'s daughter home', ['The miller\'s daughter is home alive'], { id: 'storm-the-camp', name: 'Storm the Camp', goals: ['The bandits\' camp is broken'] });
  await turn('[[QUEST_FAIL:storm-the-camp|The bandits killed her when the attack began.]]');
  await runChecker(SLUG, 'storm-the-camp', { failed: true, how: 'The bandits killed her when the attack began.' }, scripted({ goals: [{ id: 'lg1', status: 'blocked', evidence: 'The bandits killed her.' }, { id: 'g1', status: 'open' }], fallout: { name: 'The Miller\'s Grief', description: 'The miller blames the town watch and stops grinding its grain.' } }).a);
  const v8 = await line('ql-daughter');
  assert.deepStrictEqual([v8.status, v8.fallout?.name], ['lost', 'The Miller\'s Grief'], 'case 8: lost');
  const seed = await readQuest(SLUG, 'the-miller-s-grief');
  assert.deepStrictEqual([seed?.status, (await readQuestline(SLUG, seed!.questlineId))?.source], ['undiscovered', 'loose-end'], 'its fallout is a hook nobody has found yet');

  // ── Case 9: they moved her → open → a replacement ──
  await questline('ql-daughter-2', 'Bring the smith\'s son home', ['The smith\'s son is home alive'], { id: 'storm-the-tower', name: 'Storm the Tower', goals: ['The tower is taken'] });
  await turn('[[QUEST_FAIL:storm-the-tower|The tower was empty; they moved him in the night.]]');
  await runChecker(SLUG, 'storm-the-tower', { failed: true, how: 'They moved him.' }, scripted({ goals: [{ id: 'lg1', status: 'open' }, { id: 'g1', status: 'met', evidence: 'They took the empty tower.' }], next: { name: 'Where They Took Him', description: 'Find where they took him.', goals: ['Where the smith\'s son is held is known'] } }).a);
  assert.deepStrictEqual([(await line('ql-daughter-2')).status, (await readQuest(SLUG, 'where-they-took-him'))?.status], ['active', 'open'], 'case 9: replaced');

  // ── The confirmation: a questline goal called met that isn't goes back, and the retry stands ──
  await questline('ql-guard', 'Guard the well', ['The village well still runs clean'], { id: 'first-watch', name: 'First Watch', goals: ['The first night passes without harm'] });
  await turn('[[QUEST_RESOLVE:first-watch]]');
  const conf = scripted(
    { goals: [{ id: 'lg1', status: 'met', evidence: 'The well is clean this morning.' }, { id: 'g1', status: 'met', evidence: 'Nothing happened.' }] },
    { trueNow: true, stays: true, threatGone: false, why: 'whoever fouls it is still out there' },
    { goals: [{ id: 'lg1', status: 'open' }, { id: 'g1', status: 'met', evidence: 'Nothing happened.' }], next: { name: 'Who Fouls the Well', description: 'Find who has been at the well.', goals: ['Who fouls the well is known'] } },
  );
  await runChecker(SLUG, 'first-watch', { failed: false, how: 'The first night passed.' }, conf.a);
  assert.ok(conf.asked[1]!.includes('It is MET') && conf.asked[2]!.includes('was sent back') && conf.asked[2]!.includes('still out there'), 'the claim is read again, and goes back with its reason');
  assert.deepStrictEqual([(await line('ql-guard')).status, (await readQuest(SLUG, 'who-fouls-the-well'))?.status], ['active', 'open'], 'not complete: the next quest opens instead');

  // ── The cap: a questline at its last quest must be settled ──
  await questline('ql-long', 'A long road', ['The road is safe'], { id: 'q6', name: 'Sixth', goals: ['x is true'] }, { questIds: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'] });
  const cap = scripted({ goals: [{ id: 'lg1', status: 'open' }, { id: 'g1', status: 'met', evidence: 'y' }], next: { name: 'Seventh', description: 'd', goals: ['z is true'] } }, { goals: [{ id: 'lg1', status: 'met', evidence: 'The last bandit hanged.' }, { id: 'g1', status: 'met', evidence: 'y' }] });
  await turn('[[QUEST_RESOLVE:q6]]');
  await runChecker(SLUG, 'q6', { failed: false, how: 'done' }, cap.a);
  assert.ok(cap.asked[0]!.includes('last quest') && cap.asked[1]!.includes('last quest'), 'told it is the last, and held to it');
  assert.strictEqual((await line('ql-long')).status, 'complete', 'settled at the cap');

  // ── A hidden quest is its giver's: someone else offering it gets a quest of their own ──
  await upsertQuests(SLUG, [{ id: 'the-cellar', name: 'The Cellar', description: 'My bells shook.', status: 'undiscovered', log: [], addedAt: today, relatedNpc: 'old-oren', relatedLocation: 'the-plough' }]);
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'the-plough', npcs: ['reeve-maud'], conversation: { npc: 'reeve-maud' } });
  await turn('[[QUEST_ADD:the-cellar|Clear the Cellar|Deal with what moves in the cellar.]]');
  assert.strictEqual((await readQuest(SLUG, 'the-cellar'))?.status, 'undiscovered', 'the giver keeps theirs');
  const own = await readQuest(SLUG, 'clear-the-cellar');
  assert.deepStrictEqual([own?.status, own?.relatedNpc], ['open', 'reeve-maud'], 'the one offering it gets a quest of their own');
  await turn('[[QUEST_ADD:the-cellar|Clear the Cellar|Deal with what moves in the cellar.]]');
  assert.strictEqual((await readQuest(SLUG, 'clear-the-cellar-2')), null, 'taken up again from the same person: no second copy');
  // The giver's hidden job when they already gave it under another name (its notice, its headline in front): the one
  // they gave, not a second quest of the same words (veyr-c3 2026-11-24: Defend the Shelter Claim beside Mara's notice).
  await upsertQuests(SLUG, [
    { id: 'hold-the-gate', name: 'Hold the Gate', description: 'Keep the gate shut until dawn.', status: 'undiscovered', log: [], addedAt: today, relatedNpc: 'reeve-maud', relatedLocation: 'the-plough' },
    { id: 'reeve-maud-notice', name: "Reeve Maud's notice", description: 'GATE — Keep the gate shut until dawn.', status: 'open', log: [], addedAt: today, relatedNpc: 'reeve-maud', relatedLocation: 'the-plough' },
  ]);
  await turn('[[QUEST_ADD:hold-the-gate|Hold the Gate|Keep the gate shut until dawn.]]');
  assert.deepStrictEqual([(await readQuest(SLUG, 'hold-the-gate'))?.status, (await readQuest(SLUG, 'reeve-maud-notice'))?.status], ['undiscovered', 'open'], 'the job they already gave stands; no copy opens');
  // Its notice taken while talking with someone else: still its giver's (the effect names them), no copy.
  await applyEffects(SLUG, [{ type: 'quest_add', id: 'the-cellar', name: 'The Cellar', description: 'My bells shook.', relatedNpc: 'old-oren' }], 'all');
  assert.strictEqual((await readQuest(SLUG, 'the-cellar'))?.status, 'open', 'a notice stays with its poster, whoever is being talked with');
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'the-plough', npcs: ['old-oren'], conversation: { npc: 'Old Oren' } }); // the talk holds the name as said
  await turn('[[QUEST_ADD:the-cellar|The Cellar|My bells shook.]]');
  assert.strictEqual((await readQuest(SLUG, 'the-cellar'))?.status, 'open', 'its giver offers it as ever');

  // ── The resolver is here when they're the one being talked with — the talk holds the name as said ──
  const owed = { id: 'ql-x', name: 'X', status: 'complete', goals: [], questIds: [], resolver: { kind: 'npc', id: 'reeve-maud' } } as unknown as Questline;
  assert.ok(resolverHere(owed, { ...emptyManifest(), npcs: [], conversation: { npc: 'Reeve Maud' } }), 'talking with them by name');
  assert.ok(!resolverHere(owed, { ...emptyManifest(), npcs: [], conversation: { npc: 'Old Oren' } }), 'someone else');

  // ── Backup: coin from the one a finished job is owed by is its hand-in, paid once, the line resolved ──
  await upsertQuestlines(SLUG, [{ id: 'ql-roof', name: 'The Roof', status: 'complete', goals: [], questIds: [], resolver: { kind: 'npc', id: 'reeve-maud' }, reward: { text: '4 gp', coin: { denom: 'gold', amount: 4 } } } as unknown as Questline]);
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'the-plough', npcs: [], conversation: { npc: 'Reeve Maud' } });
  const purse = async () => (await Promise.all(['fixture-aria', 'fixture-bex'].map(async id => ((await getCharacter(SLUG, id)) as { gold?: number } | null)?.gold ?? 0))).reduce((a, b) => a + b, 0);
  const goldBefore = await purse();
  await applyEffects(SLUG, [{ type: 'currency_add', player: 'Aria', denom: 'gold', amount: 4 }], 'all');
  const roof = await readQuestline(SLUG, 'ql-roof');
  assert.deepStrictEqual([roof?.status, roof?.reward?.paid], ['resolved', true], 'the narrator\'s coin became the hand-in');
  assert.strictEqual(await purse() - goldBefore, 4, 'paid once, split by the hand-in');

  // ── Coin up front from the giver of the open job being talked over is an advance: kept, and off the hand-in ──
  await upsertQuests(SLUG, [{ id: 'clear-well', name: 'Clear the Well', description: 'Clear it.', status: 'open', log: [], addedAt: today, relatedNpc: 'wren-ashby', questlineId: 'ql-well' } as never]);
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'the-plough', npcs: [], conversation: { npc: 'Wren Ashby' } });
  await upsertQuestlines(SLUG, [{ id: 'ql-well', name: 'Clear the Well', status: 'active', goals: [], questIds: ['clear-well'], resolver: { kind: 'npc', id: 'wren-ashby' }, reward: { text: '10 gp', coin: { denom: 'gold', amount: 10 } } } as unknown as Questline]);
  const beforeAdvance = await purse();
  await applyEffects(SLUG, [{ type: 'currency_add', player: 'Aria', denom: 'gold', amount: 4 }], 'all');
  assert.strictEqual((await readQuestline(SLUG, 'ql-well'))?.reward?.advanceCp, 400, 'the advance is on the reward');
  await applyEffects(SLUG, [{ type: 'currency_remove', player: 'Aria', denom: 'gold', amount: 2 }, { type: 'currency_add', player: 'Aria', denom: 'gold', amount: 2 }], 'all');
  assert.strictEqual((await readQuestline(SLUG, 'ql-well'))?.reward?.advanceCp, 400, 'coin taken and given back is no advance');
  await upsertQuestlines(SLUG, [{ ...(await readQuestline(SLUG, 'ql-well'))!, status: 'complete' }]);
  await applyEffects(SLUG, [{ type: 'quest_handin', id: 'ql-well' }], 'all');
  assert.strictEqual(await purse() - beforeAdvance, 10, 'four up front, six at the hand-in: ten in all');
  // Asking about a job takes nothing on; agreeing, even with a question on the end, does.
  assert.ok(onlyAsks('"I hear you need some help — what’s the job, and what does it pay?"'), 'a question only');
  assert.ok(!onlyAsks('"Fifteen gold it is. I’ll find him — where was he last seen?"'), 'agreed, then asked');
  assert.ok(!onlyAsks('I nod. "Deal."'), 'no question at all');
  // Coin at the offer, the job not taken yet (planned, its pay set): the advance waits on that job.
  await upsertQuests(SLUG, [{ id: 'fetch-bell', name: 'Fetch the Bell', description: 'Fetch it.', status: 'undiscovered', log: [], addedAt: today, relatedNpc: 'olm-tarr', questlineId: 'ql-bell' } as never]);
  await upsertQuestlines(SLUG, [{ id: 'ql-bell', name: 'Fetch the Bell', status: 'active', goals: [], questIds: ['fetch-bell'], resolver: { kind: 'npc', id: 'olm-tarr' }, reward: { text: '8 gp', coin: { denom: 'gold', amount: 8 } } } as unknown as Questline]);
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'the-plough', npcs: [], conversation: { npc: 'Olm Tarr' } });
  await applyEffects(SLUG, [{ type: 'currency_add', player: 'Aria', denom: 'gold', amount: 3 }], 'all');
  assert.strictEqual((await readQuestline(SLUG, 'ql-bell'))?.reward?.advanceCp, 300, 'coin at the offer is that job\'s advance');

  // ── Backup: asking the one a finished job is owed by for the pay hands it in ──
  await upsertQuestlines(SLUG, [{ id: 'ql-gate', name: 'The Gate', status: 'complete', goals: [], questIds: [], resolver: { kind: 'npc', id: 'gate-warden' }, reward: { text: '3 gp', coin: { denom: 'gold', amount: 3 } } } as unknown as Questline]);
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'the-plough', npcs: ['gate-warden'] });
  assert.deepStrictEqual(await handInFromAsk(SLUG, "Warden, the gate's fixed — may I have the gold you promised?", [], null), { type: 'quest_handin', id: 'ql-gate' });
  assert.strictEqual(await handInFromAsk(SLUG, 'Nice weather today.', [], null), null, 'no ask, no hand-in');

  // ── Backup: a price the giver says aloud is the open quest's agreed pay; the player's counter-offer isn't ──
  await upsertQuests(SLUG, [{ id: 'mend-nets', name: 'Mend the Nets', description: 'Mend them.', status: 'open', log: [], addedAt: today, relatedNpc: 'tam-holt' }]);
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'the-plough', npcs: [], conversation: { npc: 'Tam Holt' } });
  const priced = await rewardFromSpeech(SLUG, [], [{ speaker: 'Aria', text: '"Eighty gold, or no deal."' }, { speaker: 'Tam Holt', text: '"I can pay you fifty gold pieces, no more."' }], null);
  assert.deepStrictEqual(priced, { type: 'quest_reward', id: 'mend-nets', reward: '50gp' }, 'the price the giver said');
  assert.strictEqual(await rewardFromSpeech(SLUG, [{ type: 'quest_reward', id: 'mend-nets', reward: '9gp' }], [{ speaker: 'Tam Holt', text: '"Fifty gold."' }], null), null, 'a tagged reward stands');
  assert.strictEqual(await rewardFromSpeech(SLUG, [], [{ speaker: 'Tam Holt', text: '"The nets are torn."' }], null), null, 'no price said, nothing set');

  // ── A one-off nobody planned: its quest done is the job done ──
  await upsertQuests(SLUG, [{ id: 'stray-cat', name: 'The Stray Cat', description: 'Find the cat.', status: 'open', log: [], addedAt: today, relatedNpc: 'reeve-maud' }]);
  await turn('[[QUEST_RESOLVE:stray-cat]]');
  await runChecker(SLUG, 'stray-cat', { failed: false, how: '' });
  assert.strictEqual((await line('ql-stray-cat')).status, 'complete', 'an unplanned one-off is complete when its quest is done');

  // ── The quest log shows what the job pays, so a payout is never news (veyr-c3 2026-11-25: Mara's 12 gp, never said) ──
  await questline('ql-paid-job', 'A paid job', ['The job is done'], { id: 'paid-job', name: 'Paid Job', goals: ['x is true'] });
  await upsertQuestlines(SLUG, [{ ...(await line('ql-paid-job')), reward: { text: '12 gp', coin: { denom: 'gold', amount: 12 } } }]);
  assert.strictEqual((await questLogUpdate(SLUG)).questlines.find(l => l.id === 'ql-paid-job')?.reward, '12 gp', 'the agreed reward is in the log');

  // ── Marked done by hand (the quest log's backup for a resolve the narrator missed): done, no XP, no coin ──
  await upsertQuests(SLUG, [{ id: 'lost-goat', name: 'The Lost Goat', description: 'Find the goat.', status: 'open', log: [], addedAt: today, relatedNpc: 'reeve-maud' }]);
  const before = await getCharacter(SLUG, 'fixture-aria');
  assert.strictEqual(await resolveByHand(SLUG, 'lost-goat'), true);
  const goat = await readQuest(SLUG, 'lost-goat');
  assert.deepStrictEqual([goat?.status, /by hand/i.test(goat?.log.at(-1)?.text ?? '')], ['resolved', true], 'done, and the log says how');
  const after = await getCharacter(SLUG, 'fixture-aria');
  assert.deepStrictEqual([after?.xp, (after as { gold?: number } | null)?.gold], [before?.xp, (before as { gold?: number } | null)?.gold], 'no XP, no coin');
  assert.strictEqual(await resolveByHand(SLUG, 'lost-goat'), false, 'only an open quest');
}

main()
  .then(() => { console.info('questline selfcheck passed'); })
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => deleteCampaign(SLUG));
