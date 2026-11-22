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

// Two roster NPCs sharing a surname is a clash on its own.
assert.deepStrictEqual(fired(base([], [], { npcs: [{ slug: 'a', name: 'Cass Reed' }, { slug: 'b', name: 'Tom Reed' }], quests: [] })), ['rosterNameClash']);

console.log('autoplay detectors selfcheck: OK');
