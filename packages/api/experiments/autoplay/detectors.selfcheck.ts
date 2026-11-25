// Standalone check for the session-audit detectors — `npx tsx experiments/autoplay/detectors.selfcheck.ts` from
// packages/api. Neutral fixtures (no campaign's names): each detector fires on its bad case and stays quiet on a
// clean session.
import assert from 'node:assert';
import type { ChatPayload } from 'shared';
import { runDetectors, type AuditContext } from './detectors.ts';

const T = new Date('2030-01-01T12:00:00').getTime();
const dm = (text: string, speaker?: string): ChatPayload => ({ text, senderName: speaker ? `${speaker} (Virtual DM)` : 'Virtual DM', timestamp: T, ...(speaker ? { speaker } : {}) });
const pc = (text: string): ChatPayload => ({ text, senderName: 'Aria', timestamp: T });
const logged = (text: string, types: string[]) => [
  { at: T, line: `[DEBUG 12:00:00] [tag] full DM response (${types.length} effect(s), 0 check request(s)):` },
  { at: T, line: text },
  ...types.map(t => ({ at: T, line: `[DEBUG 12:00:00] [tag] apply fixture audience=Aria {"type":"${t}"}` })),
];

const base = (chat: ChatPayload[], log: AuditContext['log'] = [], extra: Partial<AuditContext> = {}): AuditContext => ({
  cid: 'fixture', key: 'fixture', chat, log,
  npcs: [{ slug: 'hale-orrin', name: 'Hale Orrin' }, { slug: 'wen-sorrel', name: 'Wen Sorrel' }],
  locations: [{ slug: 'the-mill', name: 'The Mill', hasBoard: true }],
  quests: [{ id: 'mend-the-dam', name: 'Mend the Dam', description: 'Shore the dam by 09:00 tomorrow.', status: 'undiscovered' }],
  effectTypes: new Set(['quest_add', 'quest_reward', 'clock', 'travel', 'scene_state', 'event_add']),
  worldEndSecs: 13 * 3600,
  ...extra,
});
const fired = (ctx: AuditContext) => runDetectors(ctx).map(f => f.detector).sort();

// Clean: board mentioned, time fixed with an EVENT_ADD, names said aloud before narration uses them, tags applied.
const open = '[[SCENE_STATE:The Mill:Wheel turning]] A notice board by the door is thick with pinned notes.';
const fix = '"I\'m Hale Orrin. Be back by noon," he says. [[EVENT_ADD:12:00|0|The Mill|Hale returns.]] [[CLOCK:10]]';
const clean = [dm(open), pc('Who are you?'), dm(fix), pc('Fine.'), dm('Hale nods and leaves. [[CLOCK:5]]')];
assert.deepStrictEqual(fired(base(clean, [...logged(open, ['scene_state']), ...logged(fix, ['event_add', 'clock']), ...logged(clean[4]!.text, ['clock'])])), [], 'a clean session raises nothing');

// Bad: a QUEST_ADD the parser didn't read, a dropped reward, an error line, a time with no event, a name used before
// it was heard, an incidental sharing a roster name, a lapsed deadline (09:00 day 0 < 13:00), a board left out.
const quest = 'Deal. [[QUEST_ADD:watch-the-cart|Watch the Cart — keep it safe]] [[QUEST_REWARD:watch-the-cart|5gp]]';
const bad = [
  dm('[[SCENE_STATE:The Mill:Wheel turning]] Flour hangs in the air.'),
  dm(quest),
  dm('"The cart leaves at dawn," the miller says.'),
  dm('There\'s no sign of Wen anywhere, and a boy named Orrin waves at you.'),
];
const log = [
  ...logged(bad[0]!.text, ['scene_state']),
  ...logged(quest, ['quest_reward']),
  { at: T, line: '[DEBUG 12:00:00] [tag] DROPPED quest_reward — no quest "watch-the-cart"' },
  { at: T, line: '[ERROR 12:00:01] npcMemory:digest: Unexpected character' },
];
assert.deepStrictEqual(fired(base(bad, log, { quests: [{ id: 'mend-the-dam', name: 'Mend the Dam', description: 'Shore the dam by 09:00 today.', status: 'undiscovered' }] })),
  ['boardNotMentioned', 'deadlineLapsed', 'droppedEffect', 'errorLine', 'nameBeforeIntro', 'nameBeforeIntro', 'rosterNameClash', 'timeWithoutEvent', 'unappliedTag'],
  'each problem raises its detector');

// A time the game's repair scheduled is no missed event.
assert.deepStrictEqual(fired(base([dm('"Meet me at nine," she says.')], [{ at: T + 500, line: '[DEBUG 12:00:00] [tag] apply x audience=Aria {"type":"event_add","time":"21:00"}' }], { quests: [] })), []);

// An advance paid now, the rest when the job is done: no coin too soon.
assert.deepStrictEqual(fired(base([pc('Deal.'), dm('Five silver as an advance; the rest when you bring them back. [[CURRENCY_ADD:Aria:5:silver]]')], [], { quests: [] })), []);

// Two roster NPCs sharing a surname is a clash on its own.
assert.deepStrictEqual(fired(base([], [], { npcs: [{ slug: 'a', name: 'Cass Reed' }, { slug: 'b', name: 'Tom Reed' }], quests: [] })), ['rosterNameClash']);

// A quest open twice; a reply restated three times; coin taken while the words pay the player; a classifier accept of
// something never mentioned and a give of an item the line never named.
const offer = 'The keeper nods slowly and repeats that the lantern watch pays well, that the shift ends at the bell, and that the post is by the gate.';
const loop = [pc('I take the job.'), dm(offer), pc('Fine.'), dm(offer), pc('Sure.'), dm(offer), pc('Okay.'), dm(offer)];
assert.deepStrictEqual(fired(base(loop, [], { quests: [{ id: 'q', name: 'Lantern Watch', description: '', status: 'open' }, { id: 'q-2', name: 'Lantern Watch', description: '', status: 'open' }] })), ['duplicateQuest', 'repeatedReply']);
const paid = [pc('Deal.'), dm('The keeper counts out and pays you five gold for the watch. [[CURRENCY_REMOVE:Aria:5:gold]]')];
assert.deepStrictEqual(fired(base(paid, [], { quests: [] })), ['coinWrongWay']);
assert.deepStrictEqual(fired(base([pc('I hand over the coin.'), dm('He takes it. [[CURRENCY_REMOVE:Aria:5:gold]]')], [], { quests: [] })), [], 'a player paying is not coin the wrong way');
const said = pc('I will watch the gate until the bell.');
const cmdLog = [{ at: T, line: `[DEBUG 12:00:00] [two-pass] Aria: "I will watch the gate until the bell." → [{"cmd":"accept","offer":"notice:hale-orrin"},{"cmd":"give","item":"potion-of-healing","to":"keeper"}]` }];
assert.deepStrictEqual(fired(base([said], cmdLog, { quests: [] })), ['unseenCommand', 'unseenCommand']);
assert.deepStrictEqual(fired(base([dm('"Hale Orrin posted a notice," the keeper says.'), pc('I hand him my potion of healing and take Hale\'s notice.')], [{ at: T, line: cmdLog[0]!.line.replace('I will watch the gate until the bell.', "I hand him my potion of healing and take Hale's notice.") }], { quests: [] })), [], 'a mentioned notice and a named item are fine');

// A poster's short name word inside another word ("old" in "gold") isn't a mention.
const gold = [pc('I want ten gold for it.')];
const goldLog = [{ at: T, line: '[DEBUG 12:00:00] [two-pass] Aria: "I want ten gold for it." → [{"cmd":"accept","offer":"notice:old-ferryman-tobe"}]' }];
assert.deepStrictEqual(fired(base(gold, goldLog, { quests: [] })), ['unseenCommand']);

// Coin given on a promise; coin handed over now is fine.
assert.deepStrictEqual(fired(base([pc('Deal.'), dm(`"I'll pay you ten gold once the cart is home," the keeper says. [[CURRENCY_ADD:Aria:10:gold]]`)], [], { quests: [] })), ['coinTooSoon']);
assert.deepStrictEqual(fired(base([pc('Deal.'), dm('The keeper hands you ten gold. [[CURRENCY_ADD:Aria:10:gold]]')], [], { quests: [] })), []);

console.log('autoplay detectors selfcheck: OK');
