// Check for a dungeon's threads from generation to play — `tsx src/dungeon/manifest.threads.selfcheck.ts` from
// packages/api, no model calls. parseThreads keeps what names real things (a goal naming nothing becomes a judged one),
// an opening quest given survives verbatim on one revealed thread, and resolveQuestlines turns names into the ids that
// were placed — a name two creatures share is met by either — giving active questlines with open goals.
import assert from 'node:assert';
import type { DungeonEntity, DungeonRoom } from 'shared';
import type { StoryProviderAdapter } from '../providers/index.ts';
import { fetchManifest, parseThreads } from './manifest.ts';
import { resolveQuestlines } from './index.ts';

const placed = { room: new Set(['Crypt', 'Oubliette']), creature: new Set(["Miller's Daughter", 'Grave Sentinel']), loot: new Set(["The Count's Coffin"]), trap: new Set<string>(), goal: new Set(['safe']) };
const opening = [{ id: 'the-last-tithe', name: 'The Last Tithe', description: '- Find the miller\'s daughter.' }];

async function main() {
  const threads = parseThreads([
    { id: 'rescue', name: 'Rescue', premise: 'She is the tithe.', stakes: 'She dies.', revealed: true,
      goals: [
        { id: 'found', description: 'found', task: 'Find her', when: { fact: 'entity_discovered', name: "Miller's Daughter" } },
        { id: 'safe', description: 'out', task: 'Get her out', when: { fact: 'npc_left', name: "Miller's Daughter" } },
        { id: 'ghost', description: 'names nothing real', when: { fact: 'creature_dead', name: 'Nobody' } },
      ],
      opening: { id: 'the-last-tithe', name: 'Reworded By The Model', description: 'x', when: { fact: 'entity_discovered', name: "Miller's Daughter" } } },
    { id: 'count', name: 'Count', premise: 'He feeds.', stakes: 'He keeps feeding.', revealed: true,
      goals: [{ id: 'guards', description: 'guards fall', when: { fact: 'creature_dead', name: 'Grave Sentinel' } }, { id: 'pendant', description: 'gone', when: { fact: 'goal_met', name: 'safe' } }],
      leads: [
        { id: 'cold-bed', note: 'His bed is unslept.', when: { fact: 'room_entered', name: 'Oubliette' } },
        { id: 'lost-lead', note: 'finds nothing', when: { fact: 'entity_discovered', name: 'Nobody' } },
      ] },
    { id: '', name: 'no id', premise: 'dropped' },
  ], opening, placed);
  assert.deepStrictEqual(threads.map(t => t.id), ['rescue', 'count']);
  assert.deepStrictEqual(threads[0]!.opening, { ...opening[0], when: { fact: 'entity_discovered', name: "Miller's Daughter" } }, 'the given opening is kept verbatim, with the model\'s "when"');
  assert.strictEqual(threads[0]!.goals[2]!.when, undefined, 'a goal naming nothing real is judged');
  assert.deepStrictEqual([threads[0]!.goals[1]!.task, threads[0]!.goals[2]!.task], ['Get her out', 'names nothing real'], 'a goal\'s task, or its state when it has none');
  assert.strictEqual(threads[1]!.revealed, false, 'a revealed thread with no opening starts hidden');
  assert.deepStrictEqual(threads[1]!.leads?.map(l => l.id), ['cold-bed'], 'a lead naming nothing placed could never be found: dropped');

  // Placed: two sentinels share a name, the daughter is one creature.
  const rooms = [{ id: 'r-crypt', name: 'Crypt' }, { id: 'r-cell', name: 'Oubliette' }] as DungeonRoom[];
  const entities = [
    { id: 'girl', type: 'creature', name: "Miller's Daughter" },
    { id: 's1', type: 'creature', name: 'Grave Sentinel' },
    { id: 's2', type: 'creature', name: 'Grave Sentinel' },
  ] as DungeonEntity[];
  const live = resolveQuestlines(threads, entities, rooms);
  assert.deepStrictEqual(live[0]!.opening?.condition, { fact: 'entity_discovered', entityId: 'girl' });
  assert.deepStrictEqual(live[0]!.goals[1]!.condition, { fact: 'npc_left', entityId: 'girl' });
  assert.deepStrictEqual(live[1]!.goals[0]!.condition, { any: [{ fact: 'creature_dead', entityId: 's1' }, { fact: 'creature_dead', entityId: 's2' }] });
  assert.deepStrictEqual(live[1]!.goals[1]!.condition, { fact: 'goal_met', goalId: 'safe' }, 'a goal may wait on another');
  assert(live.every(t => t.status === 'active' && t.source === 'dungeon' && t.goals.every(g => g.status === 'open')), 'active, nothing met yet');
  assert.deepStrictEqual([live[0]!.goals[1]!.text, live[0]!.goals[1]!.task], ['out', 'Get her out']);
  assert.deepStrictEqual(live[1]!.leads, [{ id: 'cold-bed', note: 'His bed is unslept.', condition: { fact: 'room_searched', roomId: 'r-cell' } }], 'a room-borne lead waits on a search, not a step inside');

  // The no-model path ("cave"): the opening still lands, completing when the party leaves.
  const generic = await fetchManifest('cave', 'dungeon-crawl', {} as StoryProviderAdapter, '', [6, 10], 1, undefined, opening);
  assert.strictEqual(generic.threads.length, 1);
  assert.deepStrictEqual(generic.threads[0]!.opening, { ...opening[0], when: { fact: 'party_exit' } });
  assert.strictEqual((await fetchManifest('cave', 'dungeon-crawl', {} as StoryProviderAdapter, '', [6, 10], 1, undefined, [])).threads.length, 0);
}

void main().then(() => console.log('manifest.threads selfcheck: OK — real names kept, openings verbatim, names resolved to placed ids, leads kept only when they name something placed.'));
