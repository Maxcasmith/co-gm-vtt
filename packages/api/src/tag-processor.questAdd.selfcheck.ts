// Standalone check for QUEST_ADD parsing — `tsx src/tag-processor.questAdd.selfcheck.ts` from packages/api.
// Asserts: the pipe form parses; a name joined to its description by a dash (veyr-c2 2026-11-22) still opens the
// quest; a dash inside the description stays in it.
import assert from 'node:assert';
import type { StoryProviderAdapter } from './providers/index.ts';
import { FIXES_TIME, processVdmResponse, realSkill, repairMissedEvent } from './tag-processor.ts';

const adapter = { complete: async () => '{}' } as unknown as StoryProviderAdapter;
const questOf = async (text: string) => (await processVdmResponse(text, adapter)).effects.find(e => e.type === 'quest_add');

void (async () => {
  assert.deepStrictEqual(await questOf('[[QUEST_ADD:the-cellar|Clear the Cellar|Deal with what moves — down there.]]'),
    { type: 'quest_add', id: 'the-cellar', name: 'Clear the Cellar', description: 'Deal with what moves — down there.' });
  assert.deepStrictEqual(await questOf('[[QUEST_ADD:guard-the-wagon|Guard the Wagon — Stand watch until dawn — no sleeping.]]'),
    { type: 'quest_add', id: 'guard-the-wagon', name: 'Guard the Wagon', description: 'Stand watch until dawn — no sleeping.' });
  assert.strictEqual(await questOf('[[QUEST_ADD:bare|Just A Name]]'), undefined, 'no description: not opened');
  // The EVENT_ADD backup: what reads as a time fixed, and the narrow pass's answer as an event (or nothing).
  for (const t of ['She will be free after the inspections at dusk.', 'Meet me at the gate at 9 tonight.', 'Come back tomorrow at noon.', 'I keep the office open until about seven.']) assert.ok(FIXES_TIME.test(t), `a time: ${t}`);
  for (const t of ['The guard nods.', 'Nine guards stand by the gate.']) assert.ok(!FIXES_TIME.test(t), `not a time: ${t}`);
  const answering = (reply: string) => ({ complete: async () => reply }) as unknown as StoryProviderAdapter;
  assert.deepStrictEqual(await repairMissedEvent('x', 'y', answering('{"time":"19:00","day":0,"where":"the gate","what":"Mara is at the gate."}')), { type: 'event_add', time: '19:00', days: 0, entity: 'the gate', note: 'Mara is at the gate.' });
  assert.strictEqual(await repairMissedEvent('x', 'y', answering('{"time":null}')), null, 'no time set, no event');
  // A check named for an activity rolls the skill it is: the roll button reads the ability off a real skill.
  assert.deepStrictEqual(['Lockpick', 'perception', 'Strength', 'Climbing', 'Arcana'].map(realSkill), ['Sleight of Hand', 'Perception', 'Strength', 'Athletics', 'Arcana']);
  console.log('QUEST_ADD selfcheck: OK');
})();
