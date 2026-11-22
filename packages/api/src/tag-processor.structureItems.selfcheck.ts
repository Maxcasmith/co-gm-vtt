// Standalone check for structureItems — `tsx src/tag-processor.structureItems.selfcheck.ts` from packages/api.
// Asserts: a healing potion picked up as a plain item (PICKED_UP_ITEM) comes back a usable consumable with
// its tier's dice, and anything that doesn't heal stays a plain item without the `heals` field.
import assert from 'node:assert';
import { isConsumable } from 'shared';
import type { StoryProviderAdapter } from './providers/index.ts';
import { structureItems } from './tag-processor.ts';

const answer = {
  items: [
    { id: 'potion-of-healing', type: 'item', name: 'Potion of Healing', description: 'Red and warm.', quantity: 1, heals: 'healing' },
    { id: 'oubliette-key', type: 'item', name: 'Oubliette Key', description: 'Rusted.', quantity: 1, heals: 'none' },
  ],
};
const adapter = { complete: async () => JSON.stringify(answer) } as unknown as StoryProviderAdapter;

void structureItems('PICKED_UP_ITEM', ['potion of healing', '3 oubliette keys'], adapter).then(([potion, key]) => {
  assert(potion && isConsumable(potion), 'a healing potion is a consumable');
  assert.strictEqual(key?.quantity, 3, 'a count in front of the name is the quantity');
  assert.strictEqual(potion.quantity, 1);
  assert.strictEqual(potion.healDice, '2d4+4');
  assert(key && !isConsumable(key) && !('heals' in key), 'a key stays a plain item');
  console.log('structureItems selfcheck: OK');
});
