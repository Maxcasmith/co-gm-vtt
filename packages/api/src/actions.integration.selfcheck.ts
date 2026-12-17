// Integration check for the two-pass DM's engine half — `LLM_STUB=1 tsx src/actions.integration.selfcheck.ts`
// from packages/api. Pure parts first (the classifier's answer mapping, the turn detection, the repeat filter),
// then runActions on real storage under a throwaway campaign: a take empties the loot, a give moves the giver's
// own item object, a use spends the potion, an accept opens the quest, a check is a roll button. The
// throwaway campaign is deleted whether the checks pass or throw.
import assert from 'node:assert';
import type { ChatPayload, Dungeon } from 'shared';
import { deleteCampaign, emptyManifest, getCharacter, loadPartyAllies, readQuests, savePartyAllies, upsertQuests, writeCharacter, writeEntityPart, writeManifest } from './storage.ts';
import { buildClassifierScene, classifierPrompt, classifierSchema, fromClassifier, MAX_COMMANDS, TALK_RULES, WAIT_FOR_EVENT_SECS, waitTarget, type ClassifierScene } from './session-processor/actionClassifier.ts';
import { dropRepeats, partsFromTalk, playerTurn, runActions, type TwoPassTurn } from './actions.ts';
import { stubAdapter } from './providers/stub.ts';
import { registerDungeon, unregisterDungeon } from './state.ts';

const SLUG = '__selfcheck-actions__';

const scene: ClassifierScene = {
  speaker: 'Fixture Vance', place: 'Stables (Castle Black)',
  here: [
    { kind: 'container', id: 'locker', name: 'the Tack Locker', contents: ['a pair of silver horseshoes', '12 gold pieces'] },
    { kind: 'board', id: 'board:yard', name: 'the missive board' },
    { kind: 'offer', id: 'notice:alda-trout', name: 'notice by Alda Trout: LOST (5sp)' },
    { kind: 'offer', id: 'find-tam', name: 'The Missing Brother: find Tam' },
    { kind: 'person', id: 'fixture-vega', name: 'Fixture Vega', party: true },
  ],
  carries: { 'potion-of-healing': 'Potion of Healing ×2', torch: 'Torch' },
  usable: ['potion-of-healing'],
  spells: ['False Life'],
};

function pure() {
  // Talk: anyone of the place, never a player character (here or not), never a second talk with the one already talked with.
  const out = { ...scene, partyNames: ['Fixture Vega', 'Absent Wren'] };
  assert.deepStrictEqual(fromClassifier(out, { intent: 'act', commands: [{ cmd: 'talk', to: 'the ferryman' }] }).commands, [{ cmd: 'talk', to: 'the ferryman' }]);
  assert.strictEqual(fromClassifier(out, { intent: 'act', commands: [{ cmd: 'talk', to: 'Vega' }] }).act, false, 'a party member here is no talk');
  assert.strictEqual(fromClassifier(out, { intent: 'act', commands: [{ cmd: 'talk', to: 'Wren' }] }).act, false, 'nor one elsewhere');
  assert.strictEqual(fromClassifier({ ...out, dungeon: true }, { intent: 'act', commands: [{ cmd: 'talk', to: 'the ferryman' }] }).act, false, 'not in a dungeon');
  assert.strictEqual(fromClassifier({ ...out, talkingWith: 'the ferryman' }, { intent: 'act', commands: [{ cmd: 'talk', to: 'ferryman' }] }).act, false, 'already talking with them');
  // Mid-talk, a line said by name to another one here moves the talk to them, though the classifier called it plain
  // talk — else the next "shall we go together?" recruits the old one (veyr-c3 2026-11-25: Edrin, not Mara).
  const yard = { ...out, talkingWith: 'Captain Edrin Pell', here: [...out.here, { kind: 'person' as const, id: 'captain-edrin-pell', name: 'Captain Edrin Pell' }, { kind: 'person' as const, id: 'mara-doss', name: 'Mara Doss' }] };
  assert.deepStrictEqual(fromClassifier(yard, { intent: 'other', commands: [] }, 'I say to Mara "Did we win? Is that what you wanted?"', ''), { act: true, commands: [{ cmd: 'talk', to: 'Mara Doss' }] }, 'said to Mara: the talk is hers');
  assert.strictEqual(fromClassifier(yard, { intent: 'other', commands: [] }, 'I tell Edrin he is wrong.', '').act, false, 'said to the one already talked with: plain talk');
  assert.deepStrictEqual(fromClassifier({ ...out, here: yard.here }, { intent: 'other', commands: [] }, 'I scan the crowd, looking for Mara Doss.', '').commands, [{ cmd: 'talk', to: 'Mara Doss' }], 'seeking out someone here meets them');
  // Someone here, asked the way to or asked after by name, is met: a talk with them, not directions or a stranger's talk.
  const here2 = { ...out, town: true as const, here: yard.here };
  assert.deepStrictEqual(fromClassifier(here2, { intent: 'act', commands: [{ cmd: 'talk', to: 'the clerk' }, { cmd: 'directions', to: 'Mara Doss' }] }, 'I ask the clerk, "Do you know where Mara Doss might be?"', '').commands, [{ cmd: 'talk', to: 'Mara Doss' }], 'the way to someone here: meet them');
  assert.deepStrictEqual(fromClassifier(here2, { intent: 'other', commands: [] }, 'I ask the nearest guard: "Is there anyone named Mara Doss nearby?"', '').commands, [{ cmd: 'talk', to: 'Mara Doss' }], 'asked after by name: meet them');
  assert.deepStrictEqual(fromClassifier(here2, { intent: 'act', commands: [{ cmd: 'directions', to: 'Beryl Finch' }] }, 'Where can I find Beryl Finch?', '').commands, [{ cmd: 'directions', to: 'Beryl Finch' }], 'someone not here: directions stand');
  assert.deepStrictEqual(fromClassifier({ ...out, here: yard.here }, { intent: 'other', commands: [] }, "I look for Mara's cart.", '').commands, [], 'her things are not her');
  // Leaving: a dungeon's command only.
  assert.deepStrictEqual(fromClassifier({ ...scene, dungeon: true }, { intent: 'act', commands: [{ cmd: 'leave' }] }).commands, [{ cmd: 'leave' }]);
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'leave' }] }).act, false);
  assert.ok(JSON.stringify(classifierSchema({ ...scene, dungeon: true })).includes('"leave"'));
  assert.ok(!JSON.stringify(classifierSchema(scene)).includes('"leave"'));
  // The answer's slots back to game commands.
  assert.deepStrictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'roll', skill: 'Investigation', target: 'area' }] }).commands, [{ cmd: 'check', skill: 'Investigation', target: 'area' }]);
  assert.deepStrictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'take', from: 'notice:alda-trout' }] }).commands, [{ cmd: 'accept', offer: 'notice:alda-trout' }]);
  // Only what the moment holds: a job named in the talk or offered by the one talking, a notice off a board just read,
  // an item the player named. The rest of the turn is kept.
  const giving = { ...scene, here: [...scene.here.filter(t => t.id !== 'find-tam'), { kind: 'offer' as const, id: 'find-tam', name: 'The Missing Brother: find Tam', giver: 'old-hesk' }] };
  const accept = (recent: string, said: string, talkingWith?: string) => fromClassifier({ ...giving, ...(talkingWith ? { talkingWith } : {}) }, { intent: 'act', commands: [{ cmd: 'accept', offer: 'find-tam' }] }, said, recent).act;
  assert.strictEqual(accept('Groom: We could use a hand with the horses, pays well.', "I'll do it."), false, 'a job nobody named is not the listed one');
  assert.strictEqual(accept('Groom: My brother went missing on the moor.', "I'll find him."), true, 'its name heard');
  assert.strictEqual(accept('Hesk: Help me.', 'Fine.', 'Old Hesk'), true, 'its giver asking');
  // QUEST_ADD backup: a deal struck with the one offering it takes their only job, whatever the classifier said.
  const deal = (said: string) => fromClassifier({ ...giving, talkingWith: 'Old Hesk' }, { intent: 'other', commands: [] }, said, '').commands;
  for (const yes of ["I'll take thirty gold, then.", 'Deal.', "I'll do it."]) assert.deepStrictEqual(deal(yes), [{ cmd: 'accept', offer: 'find-tam' }], `"${yes}" takes the job`);
  for (const no of ["I'll need more details first.", "I'll think about it."]) assert.deepStrictEqual(deal(no), [], `"${no}" doesn't`);
  assert.deepStrictEqual(fromClassifier(giving, { intent: 'other', commands: [] }, 'Deal.', '').commands, [], 'nobody being talked to: no deal');
  // Recruit backup: asking the one talked with to come along runs the recruit rules; a threat makes it Intimidation.
  const along = (said: string) => fromClassifier({ ...scene, talkingWith: 'the ferryman' }, { intent: 'other', commands: [] }, said, '').commands;
  assert.deepStrictEqual(along('I want you to come with me down to that cellar.'), [{ cmd: 'recruit', approach: 'Persuasion' }]);
  assert.deepStrictEqual(along('Follow me, or else.'), [{ cmd: 'recruit', approach: 'Intimidation' }]);
  assert.deepStrictEqual(along("Don't come with me, it's dangerous."), [], 'told not to come');
  // Wait backup: the speaker settling in till a plain clock time waits; a keep-watch roll or a word to someone beside it goes.
  const waits = (said: string) => fromClassifier({ ...scene, town: true, pending: ['19:00'], here: [...scene.here, { kind: 'person', id: 'mara-doss', name: 'Mara Doss' }] }, { intent: 'act', commands: [{ cmd: 'talk', to: 'mara-doss' }, { cmd: 'check', skill: 'Perception', target: 'area' }] }, said, '').commands;
  assert.deepStrictEqual(waits('I nod to Mara Doss: "Thank you, I will wait by the table once the watch departs at 19:30."'), [{ cmd: 'wait', until: '19:30' }]);
  assert.deepStrictEqual(waits('I shall await your return at 10 p.m.'), [{ cmd: 'wait', until: '22:00' }]);
  assert.deepStrictEqual(waits('We keep watch until midnight.'), [{ cmd: 'wait', until: '00:00' }]);
  assert.deepStrictEqual(waits('I will wait until ten.').map(c => c.cmd), ['talk', 'check'], 'morning or night is not plain: left to the classifier');
  assert.deepStrictEqual(fromClassifier({ ...scene, town: true }, { intent: 'other', commands: [] }, "I'll be waiting in the courtyard when the shift ends.", '').act, false, 'nothing set to come: no wait');
  assert.deepStrictEqual(waits("I settle onto the wall. I'll be waiting in the courtyard when the shift ends."), [{ cmd: 'wait', until: 'event' }], 'waiting on something, no time: till the next event');
  // A half-said hour is the pending event's at that hour; settling in to wait is waiting.
  const waitsSet = (said: string) => fromClassifier({ ...scene, town: true, pending: ['20:30'], here: [...scene.here, { kind: 'person', id: 'mara-doss', name: 'Mara Doss' }] }, { intent: 'other', commands: [] }, said, '').commands;
  assert.deepStrictEqual(waitsSet('I step back into the yard as I settle in to wait until half‑past eight.'), [{ cmd: 'wait', until: '20:30' }], 'half-past eight: the meeting');
  assert.deepStrictEqual(waitsSet("I'll wait until eight thirty."), [{ cmd: 'wait', until: '20:30' }], 'eight thirty: the meeting');
  assert.deepStrictEqual(waitsSet("I'll wait until ten."), [], 'no event at ten: the classifier’s');
  assert.deepStrictEqual(waits("I'll wait a moment and catch my breath.").map(c => c.cmd), ['talk', 'check'], 'a while, nothing waited on: left to the classifier');
  // Leaving a talk: a goodbye, or waiting on one's own till a time — not a wait asked of them, nor one with no time.
  for (const yes of ['Goodbye for now, Mara.', 'Thank you; I shall await your return at 10 p.m.', 'Farewell.', 'I wait here until midnight.', "Safe travels, Mara. I'll be waiting in the courtyard when the shift ends."]) assert.ok(partsFromTalk(yes), yes);
  for (const no of ['Wait here until midnight.', "I'll wait while you fetch it.", 'Can we meet at ten?']) assert.ok(!partsFromTalk(no), no);
  assert.deepStrictEqual(along("You're coming with me."), [{ cmd: 'recruit', approach: 'Persuasion' }]);
  assert.deepStrictEqual(fromClassifier({ ...scene, here: [...scene.here, { kind: 'person', id: 'mara-doss', name: 'Mara Doss' }] }, { intent: 'other', commands: [] }, "Mara Doss? You're coming with me.", '').commands, [{ cmd: 'talk', to: 'Mara Doss' }, { cmd: 'recruit', approach: 'Persuasion' }], 'not talking yet: the talk starts and the ask is the recruit');
  assert.deepStrictEqual(fromClassifier({ ...scene, here: [...scene.here, { kind: 'person', id: 'mara-doss', name: 'Mara Doss' }] }, { intent: 'act', commands: [{ cmd: 'travel', to: 'nowhere-known' }] }, 'Hey, Mara Doss. I am going down. Come with me.', '').commands, [{ cmd: 'talk', to: 'Mara Doss' }, { cmd: 'recruit', approach: 'Persuasion' }], 'a failed command beside them leaves the backups standing');
  const notice = (recent: string, said = 'I take the LOST one.') => fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'accept', offer: 'notice:alda-trout' }] }, said, recent).act;
  const boardRead = 'System: You see a wooden board with 3 missives pinned to it.';
  assert.strictEqual(notice('Groom: Nice weather.'), false, 'no board read, no notice');
  assert.strictEqual(notice('Virtual DM: A missive board hangs by the door.'), false, 'the board described is not the board read');
  assert.strictEqual(notice(boardRead), true, 'right after reading the board, named by its text');
  assert.strictEqual(notice(boardRead, 'I nod and tie the rope tighter.'), false, 'a line that names no notice takes none');
  assert.strictEqual(notice('Groom: Hm.', "I'll do Alda's job."), true, 'its poster named');
  assert.strictEqual(notice('Virtual DM: Alda Trout waves from her stall.', "Thanks! I'll head down that street."), false, 'the poster named only in the recent chat takes nothing');
  // A board read is words about the board; a look over its postings is a read, not a roll.
  const verdict = (said: string, commands: NonNullable<Parameters<typeof fromClassifier>[1]['commands']>) => fromClassifier(scene, { intent: 'act', commands }, said, '').commands;
  assert.deepStrictEqual(verdict('I keep watch by the wagon until 8.', [{ cmd: 'read', target: 'board:yard' }]), [], 'a read the words never asked for');
  assert.deepStrictEqual(verdict('I examine the board for recent postings.', [{ cmd: 'check', skill: 'Investigation', target: 'area' }]), [{ cmd: 'read', target: 'board:yard' }]);
  assert.deepStrictEqual(verdict('I search the missive board, looking for any notice from Mara Doss.', [{ cmd: 'check', skill: 'Investigation', target: 'area' }]), [{ cmd: 'read', target: 'board:yard' }], 'one notice looked for is a read too');
  assert.deepStrictEqual(verdict('I search the stable for tracks.', [{ cmd: 'check', skill: 'Investigation', target: 'area' }]), [{ cmd: 'check', skill: 'Investigation', target: 'area' }], 'any other search stays a roll');
  assert.deepStrictEqual(verdict('I thank him and knot the rope.', [{ cmd: 'use', item: 'potion-of-healing', on: 'self' }]), [], 'an item never named is not used');
  assert.deepStrictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'accept', offer: 'find-tam' }, { cmd: 'accept', offer: 'find-tam' }] }).commands, [{ cmd: 'accept', offer: 'find-tam' }], 'the same command twice is one');
  assert.deepStrictEqual(fromClassifier({ ...scene, town: true }, { intent: 'act', commands: [{ cmd: 'read', target: 'board:yard' }, { cmd: 'directions', to: 'the Smithy' }] }, 'Where is the smithy? I glance at the board.').commands.map(c => c.cmd), ['directions', 'read'], 'a read keeps the way asked for');
  // Taking a notice by name right after the board was read is taking it, whatever the classifier said.
  const after = (said: string, answer: Parameters<typeof fromClassifier>[1]) => fromClassifier(scene, answer, said, boardRead).commands;
  assert.deepStrictEqual(after("I read Alda Trout's notice and say I'll find it.", { intent: 'act', commands: [{ cmd: 'read', target: 'board:yard' }] }), [{ cmd: 'accept', offer: 'notice:alda-trout' }]);
  assert.deepStrictEqual(after('I tuck the LOST notice into my pouch.', { intent: 'other', commands: [] }), [{ cmd: 'accept', offer: 'notice:alda-trout' }]);
  assert.deepStrictEqual(after('I look the LOST notice over again.', { intent: 'act', commands: [{ cmd: 'read', target: 'board:yard' }] }), [{ cmd: 'read', target: 'board:yard' }], 'reading it again is still a read');
  assert.deepStrictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'check', skill: 'Perception', target: 'area' }] }, 'I scan each flyer on the board.', '').commands, [{ cmd: 'read', target: 'board:yard' }], 'flyers are postings');
  assert.deepStrictEqual(fromClassifier(scene, { intent: 'ask', commands: [] }, 'I skim the notices on the board. What can I do next?', '').commands, [{ cmd: 'read', target: 'board:yard' }], 'a read with a question on the end');
  assert.deepStrictEqual(fromClassifier(scene, { intent: 'ask', commands: [] }, 'Who put up this board?', '').act, false, 'a question about the board is still a question');
  assert.deepStrictEqual(fromClassifier({ ...scene, town: true }, { intent: 'other', commands: [] }, 'Where can I find Alda Trout?', '').commands, [{ cmd: 'directions', to: 'Alda Trout' }], 'asking where someone named is gets the way');
  assert.deepStrictEqual(fromClassifier({ ...scene, town: true }, { intent: 'other', commands: [] }, "Do you know where I can find Alda Trout? I'm looking for work.", '').commands, [{ cmd: 'directions', to: 'Alda Trout' }], 'either word order');
  assert.strictEqual(fromClassifier({ ...scene, town: true }, { intent: 'other', commands: [] }, 'Do you know where she sells her honey?', '').act, false, 'no name, no directions');
  assert.deepStrictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'read', target: 'board:yard' }] }, 'I pull the LOST notice from the board.', boardRead).commands, [{ cmd: 'accept', offer: 'notice:alda-trout' }], 'pulling a notice from the board takes it');
  assert.deepStrictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'accept', offer: 'notice:made-up' }] }, 'I pull the LOST notice from the board.', boardRead).commands, [{ cmd: 'accept', offer: 'notice:alda-trout' }], 'an accept of an unlisted id is dropped, the backup takes the named one');
  const give = (said: string) => fromClassifier({ ...scene, here: [...scene.here, { kind: 'person', id: 'groom', name: 'Groom' }] }, { intent: 'act', commands: [{ cmd: 'give', item: 'potion-of-healing', to: 'groom' }, { cmd: 'check', skill: 'Insight', target: 'area' }] }, said, '').commands.map(c => c.cmd);
  assert.deepStrictEqual(give('Take my coin and tell me the truth.'), ['check'], 'an item never named is not handed over');
  assert.deepStrictEqual(give('I hand him a healing potion.'), ['give', 'check']);
  // A grab of what the speaker carries, held out to someone by name, is a give to them.
  const withMara = { ...scene, here: [...scene.here, { kind: 'person' as const, id: 'mara-doss', name: 'Mara Doss' }] };
  assert.deepStrictEqual(fromClassifier(withMara, { intent: 'act', commands: [{ cmd: 'talk', to: 'Mara Doss' }, { cmd: 'grab', thing: 'torch' }] }, 'I hold my torch high: "Mara Doss! Here—take this, it\'s a gift for you!"', '').commands, [{ cmd: 'talk', to: 'Mara Doss' }, { cmd: 'give', item: 'torch', to: 'mara-doss' }]);
  assert.deepStrictEqual(fromClassifier(withMara, { intent: 'act', commands: [{ cmd: 'grab', thing: 'torch' }] }, 'I grab the torch from the wall.', '').commands, [], 'the torch already in hand is no new pickup');
  assert.deepStrictEqual(fromClassifier(withMara, { intent: 'act', commands: [{ cmd: 'grab', thing: 'torch' }] }, 'I grab a spare torch from the wall.', '').commands, [{ cmd: 'grab', thing: 'torch' }], 'a second one is');
  assert.deepStrictEqual(fromClassifier(withMara, { intent: 'act', commands: [{ cmd: 'grab', thing: 'brass key' }] }, 'I grab the brass key.', '').commands, [{ cmd: 'grab', thing: 'brass key' }], 'a thing not carried is');
  // Held out with no grab at all: the give is the backup's.
  assert.deepStrictEqual(fromClassifier(withMara, { intent: 'act', commands: [{ cmd: 'talk', to: 'Mara Doss' }] }, 'I step forward, torch in hand, and greet Mara Doss: "Here, take this as a gift for the day."', '').commands, [{ cmd: 'talk', to: 'Mara Doss' }, { cmd: 'give', item: 'torch', to: 'mara-doss' }], 'a gift with only a talk is a give');
  assert.deepStrictEqual(fromClassifier(withMara, { intent: 'act', commands: [{ cmd: 'talk', to: 'Mara Doss' }] }, 'I greet Mara Doss: "Here, have a seat."', '').commands, [{ cmd: 'talk', to: 'Mara Doss' }], 'nothing carried named: no give');
  // Drinking one's own potion by name is its use, whatever the classifier called it.
  assert.deepStrictEqual(fromClassifier(scene, { intent: 'other', commands: [] }, 'I pull a Potion of Healing from my pack and uncork it, taking a sip.', '').commands, [{ cmd: 'use', item: 'potion-of-healing', on: 'self' }], 'a potion drunk is used');
  assert.deepStrictEqual(fromClassifier(scene, { intent: 'other', commands: [] }, 'I eye the potion of healing but keep it for later.', '').act, false, 'no drink, no use');
  // Not talking yet, the classifier's own talk names who is asked along.
  assert.deepStrictEqual(fromClassifier(withMara, { intent: 'act', commands: [{ cmd: 'talk', to: 'Mara Doss' }] }, '"You’re Mara Doss, right? I need you to come with me into the cellar."', '').commands, [{ cmd: 'talk', to: 'Mara Doss' }, { cmd: 'recruit', approach: 'Persuasion' }], 'the talk named who: the ask is the recruit');
  // A wait: to a time (the next one), for a length, or for something to come — anything else isn't a wait.
  const H = 3600, DAY = 86400;
  assert.strictEqual(waitTarget('00:00', 18 * H), DAY, 'until midnight: tonight\'s');
  assert.strictEqual(waitTarget('06:00', 18 * H), DAY + 6 * H, 'till dawn: tomorrow\'s');
  assert.strictEqual(waitTarget('20:30', 18 * H), 20.5 * H, 'later today');
  assert.strictEqual(waitTarget('2h', 18 * H), 20 * H);
  assert.strictEqual(waitTarget('event', 18 * H), 18 * H + WAIT_FOR_EVENT_SECS);
  for (const bad of ['soon', '25:00', '48h', '0h', '']) assert.strictEqual(waitTarget(bad, 0), null, `"${bad}" is no wait`);
  assert.deepStrictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'wait', until: '00:00' }] }).commands, [{ cmd: 'wait', until: '00:00' }]);
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'wait', until: 'a while' }] }).act, false, 'an unreadable wait is "other"');
  assert.strictEqual(fromClassifier({ ...scene, dungeon: true }, { intent: 'act', commands: [{ cmd: 'wait', until: '2h' }] }).act, false, 'no wait in a dungeon');
  const read = fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'read', target: 'board:yard' }] });
  assert.deepStrictEqual([read.act, read.commands], [true, [{ cmd: 'read', target: 'board:yard' }]], 'reading the board is the game\'s: its overlay');
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'take', from: 'nowhere' }] }).act, false, 'an id not in the scene is "other"');
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'roll', skill: 'Juggling', target: 'area' }] }).act, false, 'an unknown skill is "other"');
  assert.strictEqual(fromClassifier(scene, { intent: 'other', commands: [] }).act, false);
  const six = ['Perception', 'Investigation', 'Insight', 'Arcana', 'History', 'Religion'].map(skill => ({ cmd: 'roll', skill, target: 'area' }));
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: six }).commands.length, MAX_COMMANDS, 'held to MAX_COMMANDS where the schema isn\'t enforced');
  assert.strictEqual(fromClassifier(scene, { intent: 'ask', commands: [] }).question, true);
  const talkingNell = { ...scene, talkingWith: 'Nell' };
  assert.deepStrictEqual(fromClassifier(talkingNell, { intent: 'ask', commands: [] }), { act: false, commands: [] }, 'mid-talk a question is the NPC\'s, not the GM\'s');
  const mill = { ...scene, here: [...scene.here, { kind: 'place' as const, id: 'mill', name: 'the Mill' }] };
  const toMill = { intent: 'act', commands: [{ cmd: 'travel', to: 'mill' }] };
  assert.ok(fromClassifier(mill, toMill).act && !fromClassifier({ ...mill, talkingWith: 'Tam' }, toMill).act, 'travel is exploring\'s — none mid-talk, even unforced');
  // Only to a place the player's words name (by name or kind) — else the DM's (namesPlace).
  assert.ok(fromClassifier(mill, toMill, 'I head down to the mill').act, 'named, travels');
  assert.ok(!fromClassifier(mill, toMill, 'heading west to the peat banks').act, 'not named, the DM\'s');
  const temple = { ...scene, here: [...scene.here, { kind: 'place' as const, id: 'dawn', name: 'Temple of the Dawn' }] };
  assert.ok(fromClassifier(temple, { intent: 'act', commands: [{ cmd: 'travel', to: 'dawn' }] }, 'I go into the church').act, 'named by its kind');
  const town = { ...temple, town: true as const };
  const into = (what: string, said: string) => fromClassifier(town, { intent: 'act', commands: [{ cmd: 'travel', into: what }] }, said).act;
  assert.ok(into('nearest shop', 'I duck into the nearest shop') && into('that building', 'I go into that building'), 'into a building, in their words');
  const flagon = { ...town, here: [...town.here, { kind: 'place' as const, id: 'flagon', name: 'The Rusty Flagon' }] };
  const intoFlagon = (said: string) => fromClassifier(flagon, { intent: 'act', commands: [{ cmd: 'travel', into: 'Rusty Flagon' }] }, said).act;
  assert.ok(intoFlagon('I head to the Rusty Flagon'), 'into a listed place they named');
  assert.ok(!intoFlagon('I duck into the nearest shop'), 'into a name they never said is the DM\'s');
  // Travel backup: the speaker's own move to a listed place by name, whatever the classifier said.
  const goes = (said: string) => fromClassifier(flagon, { intent: 'other', commands: [] }, said, '').commands;
  assert.deepStrictEqual(goes('I nod to the guard, thank him, and head straight for the sign that reads “The Rusty Flagon.”'), [{ cmd: 'travel', to: 'flagon' }]);
  assert.deepStrictEqual(goes('I walk past the Rusty Flagon toward the gate.'), [], 'passing by');
  assert.deepStrictEqual(goes('I search around for the Rusty Flagon'), [{ cmd: 'travel', to: 'flagon' }], 'seeking it out');
  assert.deepStrictEqual(goes('"Go to the Rusty Flagon and wait for us there," I tell him.'), [], 'telling someone else to go');
  const leave = (said: string) => fromClassifier(town, { intent: 'act', commands: [{ cmd: 'leave' }] }, said).act;
  assert.ok(leave('We drink up and leave town') && leave('out the north gate') && leave('Let\'s get going'), 'out of the town');
  assert.ok(!leave('I leave the tavern') && !leave('I step outside for some air'), 'out of a building is the DM\'s');
  assert.ok(!into('peak banks west of causeway', 'heading to the peak banks west of causeway'), 'into somewhere that isn\'t a building is the DM\'s');
  // A cast names one of the speaker's own spells, on themselves or a party member.
  assert.ok(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'cast', spell: 'False Life', on: 'self' }] }).act);
  assert.ok(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'cast', spell: 'False Life', on: 'fixture-vega' }] }).act);
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'cast', spell: 'Fireball', on: 'self' }] }).act, false, 'a spell they don\'t know is "other"');
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'cast', spell: 'False Life', on: 'locker' }] }).act, false, 'cast on a thing is "other"');
  assert.ok(classifierPrompt(talkingNell).includes(TALK_RULES) && !classifierPrompt(scene).includes(TALK_RULES), 'talk rules ride on conversation turns only');
  // Only consumables are the game's to use up — a torch put to roots or a key in a lock goes to the DM (Castle Black).
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'use', item: 'torch' }] }).act, false, 'using a non-consumable is "other"');
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'use', item: 'potion-of-healing' }] }).act, true);
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'use', item: 'potion-of-healing', on: 'fixture-vega' }] }).act, true, 'used on a party member here');
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'use', item: 'potion-of-healing', on: 'locker' }] }).act, false, 'never on a thing');
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'grab', thing: 'wax-sealed jar' }] }).act, true, 'a loose thing needs no id');
  // Asking someone to join is only a thing while talking with them; the approach must be a real one.
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'recruit', approach: 'Persuasion' }] }).act, false, 'no recruit outside a conversation');
  const talking = { ...scene, talkingWith: "Miller's Daughter" };
  assert.deepStrictEqual(fromClassifier(talking, { intent: 'act', commands: [{ cmd: 'recruit', approach: 'Intimidation' }] }).commands, [{ cmd: 'recruit', approach: 'Intimidation' }]);
  assert.strictEqual(fromClassifier(talking, { intent: 'act', commands: [{ cmd: 'recruit', approach: 'Bribery' }] }).act, false);
  assert.strictEqual(fromClassifier(talking, { intent: 'act', commands: [{ cmd: 'recruit', approach: 'Persuasion' }] }, 'I follow your lead, ready to see where they are stored.', '').act, false, 'following them is no ask along');
  assert.deepStrictEqual(fromClassifier(talking, { intent: 'act', commands: [{ cmd: 'recruit', approach: 'Persuasion' }] }, 'Shall we go together?', '').commands, [{ cmd: 'recruit', approach: 'Persuasion' }], 'together is');
  assert.strictEqual(fromClassifier(scene, { intent: 'act', commands: [{ cmd: 'grab', thing: ' ' }] }).act, false, 'but it needs a thing');
  const ask = fromClassifier(scene, { intent: 'ask', commands: [] });
  assert(!ask.act && ask.question && /no roll/.test(ask.note ?? ''), 'a question goes to the DM marked as a question');
  assert.strictEqual(fromClassifier(scene, { intent: 'other', commands: [{ cmd: 'read', target: 'board:yard' }] }).act, true, 'a board read on "other" still opens the board');
  // Checks are never aimed at a board or a notice; take reaches notices (pulling one down).
  const variants = (classifierSchema(scene).properties.commands.items.anyOf as { properties: { cmd: { const: string }; target?: { enum: string[] }; from?: { enum: string[] } } }[]);
  const roll = variants.find(v => v.properties.cmd.const === 'roll')!;
  assert(!roll.properties.target!.enum.includes('board:yard') && !roll.properties.target!.enum.includes('find-tam'));
  assert(variants.find(v => v.properties.cmd.const === 'take')!.properties.from!.enum.includes('notice:alda-trout'));

  // A turn is one player's lines since the DM last spoke; several players, or a roll result, leave it to the DM.
  const at = (senderName: string, text: string): ChatPayload => ({ senderName, text, timestamp: 0 });
  assert.deepStrictEqual(playerTurn([at('Virtual DM', 'The stable.'), at('Vance', 'I search'), at('Vance', 'the back bay')])?.said, 'I search the back bay');
  assert.strictEqual(playerTurn([at('Virtual DM', 'x'), at('Vance', 'I search'), at('Vega', 'me too')]), null);
  assert.strictEqual(playerTurn([at('Virtual DM', 'x'), at('System', 'Vance rolls Investigation: 12')]), null);
  assert.strictEqual(playerTurn([at('Virtual DM', 'x'), { ...at('System', 'Vance rolls Investigation: 12'), breakdown: {} as never }, at('Vance', 'and?')]), null, 'a roll result is the DM\'s');
  assert.strictEqual(playerTurn([at('Virtual DM', 'The pantry.'), at('System', 'Vance casts Light.'), at('Vance', 'I investigate the area')])?.said, 'I investigate the area', 'a game notice is not part of the turn');

  // The narration's repeats of what the game ran are dropped; an NPC's own tags stay.
  const turn: TwoPassTurn = { speaker: 'Fixture Vance', scene, commands: [{ cmd: 'take', from: 'locker' }, { cmd: 'check', skill: 'Perception', target: 'area' }], outcome: { checkRequests: [], results: [], fallback: '' } };
  const kept = dropRepeats(turn, [
    { type: 'inventory_add', player: 'Fixture Vance', items: [] },
    { type: 'item_remove', holder: 'Mira Hollows', itemName: 'Key', quantity: 1 },
    { type: 'clock', secs: 30 },
  ], [{ player: 'Fixture Vance', skill: 'Perception', type: 'check' }, { player: 'Fixture Vega', skill: 'Insight', type: 'check' }]);
  assert.deepStrictEqual(kept.effects.map(e => e.type), ['item_remove', 'clock']);
  assert.deepStrictEqual(kept.checkRequests.map(r => r.player), ['Fixture Vega']);
  // A potion the game spent on a use isn't taken again by the narrator's ITEM_REMOVE for it.
  const sip = dropRepeats({ ...turn, commands: [{ cmd: 'use', item: 'potion-of-healing', on: 'self' }] }, [{ type: 'item_remove', holder: 'Fixture Vance', itemName: 'Potion of Healing', quantity: 1 }], []);
  assert.deepStrictEqual(sip.effects, [], 'one sip spends one potion');
}

async function engine() {
  const base = {
    campaignId: SLUG, species: 'Human', background: 'Sage', class: 'Fighter', stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    skillProficiencies: [], password: 'x', portraitPath: '', tokenPath: '', createdAt: new Date().toISOString(), componentPouchGranted: true,
  };
  const potion = { id: 'potion-of-healing', type: 'consumable', name: 'Potion of Healing', description: '', quantity: 2, effect: 'Restores 2d4+4 HP.', actionCost: 'bonusAction', healDice: '2d4+4' };
  await writeCharacter(SLUG, 'fixture-vance', { ...base, id: 'fixture-vance', name: 'Fixture Vance', inventory: [potion, { id: 'torch', type: 'item', name: 'Torch', description: '', quantity: 1 }] } as never);
  await writeCharacter(SLUG, 'fixture-vega', { ...base, id: 'fixture-vega', name: 'Fixture Vega', currentHp: 1 } as never);
  await upsertQuests(SLUG, [{ id: 'find-tam', name: 'The Missing Brother', description: 'Find Tam.', status: 'undiscovered', log: [], addedAt: new Date().toISOString() }]);
  const dungeon = { id: 'd1', name: 'Castle Black', rooms: [], entities: [{ id: 'locker', type: 'loot', x: 0, y: 0, name: 'the Tack Locker', discovered: true, contents: ['a pair of silver horseshoes', '12 gold pieces'] }] } as unknown as Dungeon;

  const take = await runActions(SLUG, 'all', scene, [{ cmd: 'take', from: 'locker' }], stubAdapter, dungeon);
  const vance = await getCharacter(SLUG, 'fixture-vance');
  assert.strictEqual(vance?.gold, 12, 'the coins go to the purse');
  assert(vance?.inventory?.some(i => /horseshoes/i.test(i.name)), 'the rest becomes items');
  assert.deepStrictEqual(dungeon.entities[0]!.contents, [], 'the loot is empty after');
  assert.match(take.results[0]!, /into Fixture Vance's inventory/);

  const grab = await runActions(SLUG, 'all', scene, [{ cmd: 'grab', thing: 'wax-sealed jar' }], stubAdapter, dungeon);
  assert((await getCharacter(SLUG, 'fixture-vance'))?.inventory?.some(i => /jar/i.test(i.name)), 'a loose thing goes into inventory');
  assert.match(grab.results[0]!, /put wax-sealed jar into Fixture Vance's inventory/);

  // A grab of what a container here holds is a take from it (Castle Black 2026-10-19: Elsbeth's candle stayed in its loot).
  const candle = { id: 'spiral', type: 'loot', x: 0, y: 0, name: 'Unlit Name-Candle', discovered: true, contents: ["Elsbeth's candle, tall and unlit"] };
  dungeon.entities.push(candle as never);
  const solar = { ...scene, here: [...scene.here, { kind: 'container' as const, id: 'spiral', name: 'Unlit Name-Candle', contents: candle.contents }] };
  const grabbed = await runActions(SLUG, 'all', solar, [{ cmd: 'grab', thing: 'fresh candle' }], stubAdapter, dungeon);
  assert.match(grabbed.results[0]!, /moved what was in Unlit Name-Candle/, grabbed.results[0]);
  assert.deepStrictEqual(candle.contents, [], 'taken out of the container');

  // Smashed where it lies, it's gone from its coffin and the story's milestone waiting on it is met that turn.
  const crypt = { id: 'd3', name: 'Castle Black', cells: [[1, 1]], positions: { 'Fixture Vance': { gx: 0, gy: 0 } },
    rooms: [{ id: 'crypt', name: 'Crypt', x: 0, y: 0, width: 2, height: 1 }],
    entities: [{ id: 'coffin', type: 'loot', x: 1, y: 0, name: "The Count's Coffin", discovered: true, contents: ['a black onyx pendant resting in the soil'] }],
    questlines: [{ id: 'count', name: 'Count', premise: '', stakes: '', revealed: true, status: 'active', source: 'dungeon', questIds: [], goals: [{ id: 'anchor', text: 'broken', status: 'open', condition: { fact: 'item_gone', item: 'onyx pendant' } }, { id: 'ended', text: 'The Count is ended', status: 'open' }] }] } as unknown as Dungeon;
  const smashed = await runActions(SLUG, 'all', scene, [{ cmd: 'break', thing: 'onyx pendant' }], stubAdapter, crypt);
  assert.match(smashed.results[0]!, /destroyed onyx pendant/);
  assert.deepStrictEqual(crypt.entities[0]!.contents, [], 'out of the coffin');
  assert.strictEqual(crypt.questlines![0]!.goals[0]!.status, 'met', 'the goal waiting on it is met');

  await runActions(SLUG, 'all', scene, [{ cmd: 'give', item: 'potion-of-healing', to: 'fixture-vega' }], stubAdapter, dungeon);
  const vega = await getCharacter(SLUG, 'fixture-vega');
  assert.strictEqual(vega?.inventory?.find(i => i.id === 'potion-of-healing')?.quantity, 1, 'the receiver gets one');
  assert.strictEqual((vega?.inventory?.find(i => i.id === 'potion-of-healing') as { healDice?: string } | undefined)?.healDice, '2d4+4', "it's the giver's own object, not a rebuilt one");
  assert.strictEqual((await getCharacter(SLUG, 'fixture-vance'))?.inventory?.find(i => i.id === 'potion-of-healing')?.quantity, 1, 'the giver keeps the rest');

  // Used on a party member: on a grid they must be within 5 ft, else nothing is spent.
  const hall = { id: 'd-hall', name: 'Hall', cells: [[1, 1, 1, 1]], rooms: [], entities: [], positions: { 'Fixture Vance': { gx: 0, gy: 0 }, 'Fixture Vega': { gx: 3, gy: 0 } } } as unknown as Dungeon;
  registerDungeon(SLUG, hall);
  const far = await runActions(SLUG, 'all', scene, [{ cmd: 'use', item: 'potion-of-healing', on: 'fixture-vega' }], stubAdapter, dungeon);
  assert.match(far.results[0]!, /out of reach/, far.results[0]);
  assert.strictEqual((await getCharacter(SLUG, 'fixture-vance'))?.inventory?.find(i => i.id === 'potion-of-healing')?.quantity, 1, 'out of reach, nothing spent');
  hall.positions!['Fixture Vega'] = { gx: 1, gy: 0 };
  const near5 = await runActions(SLUG, 'all', scene, [{ cmd: 'use', item: 'potion-of-healing', on: 'fixture-vega' }], stubAdapter, dungeon);
  assert.match(near5.results[0]!, /on Fixture Vega/, near5.results[0]);
  assert((await getCharacter(SLUG, 'fixture-vega'))!.currentHp! > 1, 'the ally is healed, not the user');
  assert(!(await getCharacter(SLUG, 'fixture-vance'))?.inventory?.some(i => i.id === 'potion-of-healing'), 'using the last one spends it');
  unregisterDungeon(SLUG, hall.id);

  await runActions(SLUG, 'all', scene, [{ cmd: 'accept', offer: 'find-tam' }], stubAdapter, dungeon);
  assert.strictEqual((await readQuests(SLUG, ['open'])).find(q => q.id === 'find-tam')?.status, 'open', 'an accepted job opens its quest');

  // No talk open: the one on the party's side in sight is who "come with me" is for — not through her cell's bars.
  const cell = { id: 'd2', name: 'Castle Black', cells: [[1, 1, 1, 1, 1]], rooms: [], positions: { 'Fixture Vance': { gx: 0, gy: 0 } },
    entities: [{ id: 'nell', type: 'creature', x: 4, y: 0, name: 'Nell', discovered: true, statBlock: { side: 'party' } },
      { id: 'gate', type: 'door', x: 2, y: 0, name: 'Cell gate', doorState: 'locked', transparency: 1 }] } as unknown as Dungeon;
  assert(!(await buildClassifierScene(SLUG, 'Fixture Vance', 'all', cell)).talkingWith, 'not through a shut gate, bars or not');
  (cell.entities[1] as { doorState: string }).doorState = 'open';
  const near = await buildClassifierScene(SLUG, 'Fixture Vance', 'all', cell);
  assert(near.talkingWith === 'Nell' && near.nearby, 'the gate open, she can be asked along');
  assert(near.here.some(t => t.kind === 'person' && t.name === 'Nell'), 'she is someone here to hand things to');

  // Told to wait, an ally travelling with the party stays where the speaker stands (Castle Black 2026-10-19: Elsbeth at the gate).
  await savePartyAllies(SLUG, [{ id: 'elsbeth', name: 'Elsbeth Hale', ownerId: 'fixture-vance', side: 'party' } as never]);
  const gate = await buildClassifierScene(SLUG, 'Fixture Vance', 'all', cell);
  assert(gate.here.some(t => t.kind === 'ally' && t.id === 'elsbeth'), 'she is listed as travelling with the party');
  assert.strictEqual(fromClassifier(gate, { intent: 'act', commands: [{ cmd: 'dismiss', ally: 'elsbeth' }] }).act, true);
  const left = await runActions(SLUG, 'all', gate, [{ cmd: 'dismiss', ally: 'elsbeth' }], stubAdapter, cell);
  assert.match(left.results[0]!, /Elsbeth Hale parted from the party and stays here/);
  assert(!(await loadPartyAllies(SLUG)).length && cell.entities.some(e => e.id === 'elsbeth'), 'off the roster, on the map');

  const check = await runActions(SLUG, 'all', scene, [{ cmd: 'check', skill: 'Perception', target: 'area' }], stubAdapter, dungeon);
  assert.deepStrictEqual(check.checkRequests, [{ player: 'Fixture Vance', skill: 'Perception', type: 'check' }]);
  assert.strictEqual(check.fallback, 'Fixture Vance sets to it.', 'a plain line to post if the DM comes back empty');
  // Steps stop at the first roll: what's after it waits on the roll, as the DM's.
  const twice = await runActions(SLUG, 'all', scene, [{ cmd: 'check', skill: 'Perception', target: 'area' }, { cmd: 'check', skill: 'Investigation', target: 'area' }], stubAdapter, dungeon);
  assert.strictEqual(twice.checkRequests.length, 1, 'one roll button, the first');
  assert.ok(twice.results.some(r => r.startsWith('stopped at the roll')));
  // Talking to someone the world knows, whose home is elsewhere, doesn't bring them here.
  await writeManifest(SLUG, { ...emptyManifest(), currentLocation: 'the-stables' });
  await writeEntityPart(SLUG, 'npc', 'hilda-far', 'profile', '# Hilda Far\n**Found at:** [[the-far-mill]]\n');
  const away = await runActions(SLUG, 'all', { ...scene, here: scene.here.filter(t => t.kind !== 'person') }, [{ cmd: 'talk', to: 'Hilda Far' }], stubAdapter);
  assert.ok(away.results.some(r => r.includes("isn't here")), 'an absent NPC is not conjured');
  // Unless the GM stood her on the group's map, in sight (coGm/npcTokens.ts).
  const stood = (discovered: boolean) => ({ ...dungeon, entities: [{ id: 'tok', type: 'npc', npc: 'hilda-far', name: 'Hilda Far', x: 0, y: 0, discovered }] }) as unknown as Dungeon;
  const talkTo = async (d: Dungeon) => (await runActions(SLUG, 'all', { ...scene, here: scene.here.filter(t => t.kind !== 'person') }, [{ cmd: 'talk', to: 'Hilda Far' }], stubAdapter, d)).results.some(r => r.includes("isn't here"));
  assert.deepStrictEqual([await talkTo(stood(false)), await talkTo(stood(true))], [true, false], 'a visible token is someone here; a hidden one is not');

  // A typed cast (Castle Black 2026-10-19, Luna): refused before the narration with sword and shield in hand — nothing
  // spent — then, with a hand free, Magic Initiate's charge pays for it and the temp HP land.
  const alcohol = { id: 'material-drop-of-alcohol', type: 'item', name: 'Drop of Alcohol', description: '', quantity: 1, weight: 0 };
  const longsword = { id: 'longsword', type: 'weapon', name: 'Longsword', description: '', quantity: 1, damage: '1d8', damageType: 'slashing', attackBonus: 0, range: 5, properties: [], isFinesse: false };
  const shield = { id: 'shield', type: 'armor', name: 'Shield', description: '', quantity: 1, armorType: 'none', acBonus: 2, isShield: true };
  await writeCharacter(SLUG, 'fixture-luna', {
    ...base, id: 'fixture-luna', name: 'Fixture Luna', level: 1, maxHp: 12, currentHp: 12, tempHp: 0, speciesOriginFeat: 'Magic Initiate (Wizard)',
    spells: ['False Life'], spellSources: { 'False Life': 'Magic Initiate (Wizard)' }, inventory: [alcohol, longsword, shield],
    equipment: { mainHand: 'longsword', offHand: 'shield' },
  } as never);
  const luna = { ...scene, speaker: 'Fixture Luna', carries: {}, usable: [] };
  const blocked = await runActions(SLUG, 'all', luna, [{ cmd: 'cast', spell: 'False Life', on: 'self' }], stubAdapter, dungeon);
  assert.ok(blocked.results[0]?.includes('could not cast False Life') && /Somatic/.test(blocked.results[0]), `refused for the hands: ${blocked.results[0]}`);
  const unpaid = await getCharacter(SLUG, 'fixture-luna');
  assert.strictEqual(unpaid?.tempHp ?? 0, 0);
  assert.deepStrictEqual(unpaid?.resourceUses ?? {}, {}, 'a refused cast spends nothing');
  await writeCharacter(SLUG, 'fixture-luna', { ...unpaid!, equipment: { mainHand: 'longsword' } });
  const cast = await runActions(SLUG, 'all', luna, [{ cmd: 'cast', spell: 'False Life', on: 'self' }], stubAdapter, dungeon);
  assert.ok(cast.results[0]?.includes('applied its effect'), cast.results[0]);
  const paid = await getCharacter(SLUG, 'fixture-luna');
  assert.ok((paid?.tempHp ?? 0) >= 6, `False Life gives 2d4+4 temp HP, got ${paid?.tempHp}`);
  assert.notDeepStrictEqual(paid?.resourceUses ?? {}, {}, 'Magic Initiate\'s charge pays for it');
}

pure();
engine()
  .then(() => console.log('actions.integration selfcheck: OK — answers map to commands, one-speaker turns, repeats dropped, take/grab/break/give/use/accept/dismiss/check/cast run on real storage.'))
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => deleteCampaign(SLUG));
