// `npx tsx src/rest.food.selfcheck.ts` from packages/api — a fed Long Rest takes an Exhaustion level off; a hungry one
// puts one on, and the sixth level kills. Food points, the voyage's smallest-first pick, and eating from a pack.
import assert from 'node:assert';
import type { Character, InventoryItem } from 'shared';
import { eatFood, foodItem, foodPoints, foodPointsOf, pickFood } from 'shared';
import { applyLongRest } from './rest.ts';

const hero = (o: Partial<Character>) => ({
  class: 'Fighter', level: 3, maxHp: 28, currentHp: 5, stats: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, ...o,
}) as Character;

const fed = applyLongRest(hero({ exhaustion: 2 }), true);
assert.strictEqual(fed.exhaustion, 1, 'fed: one level off');
assert.strictEqual(applyLongRest(hero({}), true).exhaustion, undefined, 'no Exhaustion, nothing to change');

const crystal = { id: 'c', type: 'item', name: 'Crystal', quantity: 1, focusSpent: ['Lightning Bolt'] } as unknown as InventoryItem;
assert.deepStrictEqual(applyLongRest(hero({ inventory: [crystal] }), true).inventory?.[0]?.focusSpent, [], "a crystal's spells come back");

const hungry = applyLongRest(hero({ exhaustion: 2 }), false);
assert.strictEqual(hungry.exhaustion, 3, 'hungry: none off, one on');
assert.strictEqual(hungry.currentHp, hungry.maxHp, 'still a Long Rest — HP back');
assert.strictEqual(hungry.deathState, undefined);

const starved = applyLongRest(hero({ exhaustion: 5 }), false);
assert.deepStrictEqual([starved.exhaustion, starved.currentHp, starved.deathState], [6, 0, 'dead'], 'the sixth level kills');

// Points: the item's own, else the catalog's by name, else any "Rations" an old save or the DM named loosely.
assert.strictEqual(foodPointsOf(foodItem('cheese')), 5);
assert.strictEqual(foodPointsOf({ name: 'salted meat' }), 10, 'catalog by name, any case');
assert.strictEqual(foodPointsOf({ name: 'Rations' }), 20, 'a loose "Rations" is a day');
assert.strictEqual(foodPointsOf({ name: 'Generations of Kings' }), 0, 'not food');
assert.strictEqual(foodPoints({ inventory: [{ ...foodItem('bread'), quantity: 4 }, { name: 'Rope', quantity: 1 }] }), 12);

// Smallest first, stopping at the target; null when it all falls short.
const stock = [{ item: { ...foodItem('rations'), quantity: 2 } }, { item: { ...foodItem('bread'), quantity: 5 } }];
assert.deepStrictEqual(pickFood(stock, 20)?.map(p => [p.entry.item.id, p.qty]), [['bread', 5], ['rations', 1]], 'bread first, then a ration');
assert.deepStrictEqual(pickFood(stock, 9)?.map(p => [p.entry.item.id, p.qty]), [['bread', 3]], 'only as much bread as it needs');
assert.strictEqual(pickFood(stock, 100), null, 'not enough');

const pack = [{ id: 'b', quantity: 3 }, { id: 'r', quantity: 1 }, { id: 'x', quantity: 1 }];
assert.deepStrictEqual(eatFood(pack, [{ itemId: 'b', qty: 2 }, { itemId: 'r', qty: 1 }]), [{ id: 'b', quantity: 1 }, { id: 'x', quantity: 1 }], 'stacks drop, empties go');
console.log('food selfcheck: OK');
