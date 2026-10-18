// Check for the Help action — `tsx src/help.selfcheck.ts` from packages/api (pure). Advantage only when the helper is
// trained in the skill the helped one rolls; used up by the next check either way; cleared when the helped one is
// answered without a roll.
import assert from 'node:assert';
import type { Character } from 'shared';
import { clearHelp, offerHelp, takeHelp } from './help.ts';

const cress = { name: 'Cress', skillProficiencies: ['Arcana', 'Investigation'], background: '' } as unknown as Character;
const chars = [cress];

offerHelp('c', 'Cress', 'Shifter');
assert.deepStrictEqual(takeHelp('c', 'Shifter', 'Arcana', chars), { advantage: true }, 'trained in what Shifter rolls');
assert.deepStrictEqual(takeHelp('c', 'Shifter', 'Arcana', chars), { advantage: false }, 'used up');

offerHelp('c', 'Cress', 'Shifter');
assert.match(takeHelp('c', 'Shifter', 'Athletics', chars).why ?? '', /isn't trained in Athletics/);
assert.strictEqual(takeHelp('c', 'Shifter', 'Arcana', chars).advantage, false, "gone after a check it didn't fit");

offerHelp('c', 'Cress', 'Shifter');
clearHelp('c', 'Shifter');
assert.strictEqual(takeHelp('c', 'Shifter', 'Investigation', chars).advantage, false, 'answered without a roll');
console.log('help selfcheck: ok');
