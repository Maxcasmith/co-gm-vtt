import assert from 'node:assert/strict';
import type { Character } from 'shared';
import { hitDiceLeft, hitDicePool } from 'shared';
import { applyLongRest, applyShortRest } from './rest.ts';

const char = {
  class: 'Fighter', level: 6,
  classes: [{ class: 'Fighter', level: 2 }, { class: 'Bard', level: 2 }, { class: 'Cleric', level: 2 }],
  maxHp: 100, currentHp: 1,
  stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
} as Character;
assert.deepEqual(hitDicePool(char), [10, 10, 8, 8, 8, 8], 'same-size classes merge');
assert.deepEqual(hitDiceLeft({ ...char, hitDiceUsed: 3 }), [8, 8, 8], 'legacy counts remain compatible');
const oldRandom = Math.random;
try {
  Math.random = () => 0.99;
  const first = applyShortRest(char, 1, { 8: 1 });
  assert.equal(first.hpGained, 8, 'selected die size is rolled');
  assert.deepEqual(hitDiceLeft({ ...char, ...first }), [10, 10, 8, 8, 8], 'd8 can be spent before d10');
  const second = applyShortRest({ ...char, ...first }, 0, { 8: 99, 10: -2, 12: 99 });
  assert.equal(second.hitDiceUsed, 4, 'selection capped by available size');
  assert.deepEqual(hitDiceLeft({ ...char, ...second }), [10, 10]);
  const restored = applyLongRest({ ...char, ...second }, true);
  assert.equal(restored.hitDiceUsed, 1);
  assert.deepEqual(hitDiceLeft({ ...char, ...restored }), [10, 10, 8, 8, 8], 'long rest restores per-size counts');
  const legacy = applyShortRest({ ...char, hitDiceUsed: 1 }, 1);
  assert.deepEqual(legacy.hitDiceUsedBySize, { 10: 2 }, 'legacy and offline spending stays largest first');
  assert.equal(applyShortRest(char, 0, { 8: NaN, 10: Infinity }).hitDiceUsed, 0);
} finally {
  Math.random = oldRandom;
}
console.log('rest hit dice by size selfcheck: OK');
