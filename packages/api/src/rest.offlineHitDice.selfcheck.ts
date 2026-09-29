// `npx tsx src/rest.offlineHitDice.selfcheck.ts` from packages/api — how many Hit Dice an offline
// party member spends on a Short Rest (the fewest that reach 90% HP on the average roll).
import assert from 'node:assert';
import type { Character } from 'shared';
import { offlineHitDiceToSpend } from './rest.ts';

const barbarian = (o: Partial<Character>) => ({
  class: 'Barbarian', level: 5, maxHp: 20, stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, ...o,
}) as Character;

assert.strictEqual(offlineHitDiceToSpend(barbarian({ currentHp: 2 })), 3, 'd12 at 2/20: 16 short of 18, 6.5 a die');
assert.strictEqual(offlineHitDiceToSpend(barbarian({ currentHp: 19 })), 0, 'already above 90%');
assert.strictEqual(offlineHitDiceToSpend(barbarian({ currentHp: 0, hitDiceUsed: 4 })), 1, 'capped by dice left');
assert.strictEqual(offlineHitDiceToSpend(barbarian({ currentHp: 2, stats: { str: 10, dex: 10, con: 18, int: 10, wis: 10, cha: 10 } })), 2, 'Con adds per die');
console.log('offline hit dice selfcheck: OK');
