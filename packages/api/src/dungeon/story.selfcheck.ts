// Standalone check for story.ts's trigger parsing — door conditions and the setback flag. No model call:
// `tsx src/dungeon/story.selfcheck.ts` from packages/api.
import assert from 'node:assert/strict';
import type { Dungeon } from 'shared';
import { parseStory, storyPrompt } from './story.ts';

const d = {
  id: 'd', name: 'Keep', width: 4, height: 4, cells: [],
  rooms: [{ id: 'r-gate', name: 'Gate', x: 0, y: 0, width: 2, height: 2 }, { id: 'r-cell', name: 'Cell', x: 2, y: 0, width: 2, height: 2 }],
  entities: [{ id: 'door-cell', type: 'door', name: 'Cell gate', x: 2, y: 1, discovered: true, doorState: 'locked' }],
} as unknown as Dungeon;

const story = parseStory(d, {
  core: 'A count rules here.',
  triggers: [
    { id: 'gate-drops', note: 'the castle keeps its tithe', setback: true, when: { fact: 'door_opened', name: 'Cell gate' }, then: [{ cmd: 'DETAIL', where: 'Gate', text: 'The portcullis has dropped.' }] },
    { id: 'plain', note: 'n', when: { fact: 'room_entered', name: 'Gate' }, then: [{ cmd: 'DETAIL', where: 'Gate', text: 'Wind.' }] },
    { id: 'no-door', note: 'n', when: { fact: 'door_opened', name: 'Nowhere door' }, then: [{ cmd: 'DETAIL', where: 'Gate', text: 'x' }] },
  ],
});
assert.ok(story);
assert.deepEqual(story.triggers.map(t => t.id), ['gate-drops', 'plain'], 'a door that names nothing is dropped');
assert.deepEqual(story.triggers[0]!.when, { fact: 'door_state', doorId: 'door-cell', state: 'open' });
assert.equal(story.triggers[0]!.setback, true);
assert.equal(story.triggers[1]!.setback, undefined);
assert.match(storyPrompt(d, 's'), /SETBACK/);
assert.match(storyPrompt(d, 's'), /Doors: Cell gate/);
// A boss's weakness goes to the story as a hidden truth someone can tell of; without one, nothing is said.
assert.doesNotMatch(storyPrompt(d, 's'), /boss's weakness/);
const held = { ...d, pendingSpawns: [{ roomId: 'r', statBlock: { id: 'c', name: 'The Count', isBoss: true, weakness: { kind: 'vulnerability', damageType: 'Radiant', lore: 'Dawn-light burns him.' } } }] } as unknown as Dungeon;
assert.match(storyPrompt(held, 's'), /The boss's weakness — a hidden truth: The Count: Dawn-light burns him\./);

console.log('story selfcheck ok');
