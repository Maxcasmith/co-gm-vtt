// Runnable check for the wand judge's scoring (wandJudge.ts): `LLM_STUB=1 tsx src/wandJudge.selfcheck.ts`. No model call — a fake provider answers.
import assert from 'node:assert';
import { WAND_CORES } from 'shared';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import { judgeWand, respectDelta } from '@/wandJudge.ts';

const lines = ['Aria: I kneel before the warlord and beg him to spare the village.', '(game) Aria casts Fire Bolt at the goblin.'];

assert.strictEqual(respectDelta([{ statement: 6, quote: 'beg him to spare the village' }], lines), -1, 'a reject with a real quote: -1');
assert.strictEqual(respectDelta([{ statement: 6, quote: 'beg him' }, { statement: 8, quote: 'I kneel before the warlord' }], lines), -2, 'two rejects');
assert.strictEqual(respectDelta([{ statement: 2, quote: 'charged the dragon' }], lines), 0, 'a quote not in the lines does not count');
assert.strictEqual(respectDelta([{ statement: 6, quote: 'beg him' }, { statement: 6, quote: 'spare the village' }], lines), -1, 'a statement counts once');
assert.strictEqual(respectDelta([{ statement: 1, quote: 'casts Fire Bolt at the goblin' }, { statement: 2, quote: 'casts Fire Bolt at the goblin' }, { statement: 3, quote: 'Fire Bolt' }], lines), 1, 'one quote (or a piece of it) backs one statement');
assert.strictEqual(respectDelta([{ statement: 11, quote: 'beg him' }, { statement: 0, quote: 'beg him' }, { statement: '3', quote: 'beg him' }], lines), 0, 'numbers outside 1-10 are dropped');
assert.strictEqual(respectDelta([{ statement: 1, quote: 'ar' }], lines), 0, 'a quote too short to show anything');
assert.strictEqual(respectDelta([{ statement: 1, quote: 'Fire Bolt' }, { statement: 6, quote: 'kneel' }], lines), 0, 'a respect and a reject cancel');
assert.strictEqual(respectDelta([{ statement: 1, quote: 'ria casts' }], lines), 0, 'quotes match whole words, not inside them');

const answering = (raw: string): StoryProviderAdapter => ({ chat: async () => raw }) as unknown as StoryProviderAdapter;
const dragon = WAND_CORES.dragon;
assert.strictEqual(await judgeWand(answering('{"matches":[{"statement":6,"quote":"beg him to spare the village"}]}'), 'selfcheck', dragon, 'Aria', lines, []), -1);
assert.strictEqual(await judgeWand(answering('{"matches":[]}'), 'selfcheck', dragon, 'Aria', lines, []), 0, 'nothing matched');
assert.strictEqual(await judgeWand(answering('not json'), 'selfcheck', dragon, 'Aria', lines, []), null, 'a broken answer moves nothing');

console.log('wandJudge selfcheck ok');
