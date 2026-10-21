// Standalone check for dice.ts bossCr — `npx tsx src/combat/dice.bossCr.selfcheck.ts` from packages/api.
// The 2024 DMG High budget at the level the party reaches the boss (one above its start), spent on one creature.
import assert from 'node:assert';
import { bossCr, crToXp } from './dice.ts';

assert.strictEqual(bossCr(4, 1), 3, 'four level 1s reach it at level 2: 800 XP buys CR 3 (700), not CR 4 (1,100)');
assert.strictEqual(bossCr(1, 3), 2, 'a lone level 3 reaches it at 4: 500 XP buys CR 2');
assert.strictEqual(bossCr(4, 4), 8, 'four level 4s at 5: 4,400 XP buys CR 8 (3,900)');
assert.strictEqual(crToXp(13), 10000, 'XP past CR 10 is the book\'s, not a guess');
console.log('dice.bossCr selfcheck OK');
