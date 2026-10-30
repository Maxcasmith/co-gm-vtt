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

// A setback may change how rooms look and open a way out; no other trigger may.
const shifted = parseStory(d, {
  core: 'c',
  triggers: [
    { id: 'turn', note: 'n', setback: true, when: { fact: 'room_entered', name: 'Cell' }, then: [{ cmd: 'ROOM', where: 'Gate', light: 'dark', air: 'fog' }, { cmd: 'EXIT', where: 'Cell', text: 'a drain' }] },
    { id: 'quiet', note: 'n', when: { fact: 'room_entered', name: 'Gate' }, then: [{ cmd: 'ROOM', where: 'Gate', light: 'dim' }, { cmd: 'DETAIL', where: 'Gate', text: 'x' }] },
  ],
})!;
assert.deepEqual(shifted.triggers[0]!.then, [{ cmd: 'ROOM', roomId: 'r-gate', light: 'dark', air: 'fog' }, { cmd: 'EXIT', roomId: 'r-cell', how: 'a drain' }]);
assert.deepEqual(shifted.triggers[1]!.then.map(c => c.cmd), ['DETAIL'], 'only the setback changes the rooms');
assert.doesNotMatch(storyPrompt(d, 's'), /hunters are sent|freed captive/, 'the setback is never framed as an attack');

// A setback that changes only one thing is sent back; given up on, it is still kept.
{
  const { writeDungeonStory } = await import('./story.ts');
  const one = { id: 'drop', note: 'n', setback: true, when: { fact: 'door_opened', name: 'Cell gate' }, then: [{ cmd: 'DETAIL', where: 'Gate', text: 'x' }] };
  const asked: string[] = [];
  const replies = [{ core: 'c', triggers: [one] }, { core: 'c', triggers: [one] }, { trigger: one }, { trigger: one }];
  const provider = { stream: async (p: string) => { asked.push(p); return JSON.stringify(replies.shift() ?? {}); } } as never;
  const kept = structuredClone(d);
  assert.ok(await writeDungeonStory(kept, 's', provider));
  assert.match(asked[1]!, /changes only one thing/);
  assert.strictEqual(kept.story!.triggers.filter(t => t.setback).length, 1, 'kept, not lost');
}

console.log('story selfcheck ok');
