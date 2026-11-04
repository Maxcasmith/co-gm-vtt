// `npx tsx src/rest.rations.selfcheck.ts` from packages/api — a Long Rest eats a day's rations;
// with none it takes no Exhaustion off and puts one on, and the sixth level kills.
import assert from 'node:assert';
import type { Character, InventoryItem } from 'shared';
import { rationCount } from 'shared';
import { applyLongRest } from './rest.ts';

const rations = (quantity: number) => ({ id: 'r', type: 'gear', name: 'Rations (1 day)', quantity }) as unknown as InventoryItem;
const rope = { id: 'p', type: 'gear', name: 'Rope', quantity: 1 } as unknown as InventoryItem;
const hero = (o: Partial<Character>) => ({
  class: 'Fighter', level: 3, maxHp: 28, currentHp: 5, stats: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, ...o,
}) as Character;

const fed = applyLongRest(hero({ inventory: [rope, rations(3)], exhaustion: 2 }));
assert.strictEqual(rationCount(fed), 2, 'one day eaten');
assert.strictEqual(fed.exhaustion, 1, 'fed: one level off');
assert.ok(fed.inventory?.some(i => i.name === 'Rope'), 'the rest of the pack untouched');

const crystal = { id: 'c', type: 'item', name: 'Crystal', quantity: 1, focusSpent: ['Lightning Bolt'] } as unknown as InventoryItem;
assert.deepStrictEqual(applyLongRest(hero({ inventory: [crystal, rations(1)] })).inventory?.[0]?.focusSpent, [], "a crystal's spells come back");

const last = applyLongRest(hero({ inventory: [rations(1)] }));
assert.deepStrictEqual(last.inventory, [], 'the last ration leaves the pack');
assert.strictEqual(last.exhaustion, undefined, 'no Exhaustion, nothing to change');

const hungry = applyLongRest(hero({ inventory: [rope], exhaustion: 2 }));
assert.strictEqual(hungry.exhaustion, 3, 'hungry: none off, one on');
assert.strictEqual(hungry.currentHp, hungry.maxHp, 'still a Long Rest — HP back');
assert.strictEqual(hungry.deathState, undefined);

const starved = applyLongRest(hero({ inventory: [], exhaustion: 5 }));
assert.deepStrictEqual([starved.exhaustion, starved.currentHp, starved.deathState], [6, 0, 'dead'], 'the sixth level kills');
assert.strictEqual(rationCount({ inventory: [{ name: 'Ration', quantity: 2 }, { name: 'rations', quantity: 1 }, { name: 'Generations of Kings' }] }), 3, 'name match only on rations');
console.log('rations selfcheck: OK');
