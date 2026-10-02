// Runnable check for planBackstory — `tsx src/backstorySync.selfcheck.ts` from packages/api.
// Asserts the guarantee: every NPC gets a place, every quest an NPC-or-fallback place.
import assert from 'node:assert';
import type { WorldMapState } from 'shared';
import { planBackstory } from './backstorySync.ts';

const at = { q: 0, r: 0 };
const map = { seed: 's', locations: {
  tarnhold: { name: 'Tarnhold', hex: at, kind: 'settlement', known: true, revealed: true, aliases: [] },
  'the-shrine': { name: 'The Shrine', hex: at, kind: 'site', parent: 'tarnhold', known: false, revealed: true, aliases: [] },
}, groupHexes: {}, roads: [] } as unknown as WorldMapState;

const plan = planBackstory({
  npcs: [
    { name: 'Hag Ushra', place: "The Ferryman's Teahouse" },          // a new place, by name
    { name: 'Hag Mereth', place: 'the-shrine' },                       // an existing slug
    { name: 'Old Tam', place: 'nowhere-at-all' },                      // bad anchor → fallback
    { name: 'Nell' },                                                  // no anchor → fallback
    { name: 'Hag Ushra', place: 'the-shrine' },                        // duplicate name ignored
  ],
  locations: [
    { name: "The Ferryman's Teahouse", description: 'A bog hut.', inTown: null },
    { name: 'The Salt Cellar', inTown: 'tarnhold' },
    { name: 'The Salt Cellar', inTown: 'tarnhold' },                   // duplicate ignored
    { name: 'The Shrine' },                                            // already on the map: not re-added
    { name: 'Bad Parent', inTown: 'the-shrine' },                      // not a settlement → wilds
  ],
  quests: [
    { id: 'kill-muhmm', name: 'Kill Mu\'hmm', description: 'An aboleth.', npc: 'Hag Ushra' },
    { id: 'orphan', name: 'Orphan', description: 'No such NPC.', npc: 'Nobody' },
    { name: 'no id', description: 'dropped' },
  ],
}, map, 'tarnhold');

assert.deepStrictEqual(plan.places.map(p => [p.slug, p.inTown]), [['the-ferryman-s-teahouse', null], ['the-salt-cellar', 'tarnhold'], ['bad-parent', null]]);
assert.deepStrictEqual(plan.npcs.map(n => [n.slug, n.place]), [['hag-ushra', 'the-ferryman-s-teahouse'], ['hag-mereth', 'the-shrine'], ['old-tam', 'tarnhold'], ['nell', 'tarnhold']]);
assert.deepStrictEqual(plan.quests.map(q => [q.id, q.relatedNpc, q.relatedLocation]), [['kill-muhmm', 'hag-ushra', 'the-ferryman-s-teahouse'], ['orphan', undefined, 'tarnhold']]);
console.log('backstorySync selfcheck ok');
