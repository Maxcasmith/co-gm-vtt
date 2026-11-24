// Standalone check for parseLlmJson — `npx tsx src/utils/llmJson.selfcheck.ts` from packages/api.
// Asserts: plain and lightly broken JSON parse as before; an answer wrapped in prose parses from its JSON; prose with no
// JSON in it still throws, so callers keep logging it.
import assert from 'node:assert';
import { parseLlmJson } from './llmJson.ts';

assert.deepStrictEqual(parseLlmJson('{"a": 1, "b": null"}'), { a: 1, b: null }, 'stray quote after a literal');
assert.deepStrictEqual(parseLlmJson('{"summary": "She won’t say."}'), { summary: 'She won’t say.' }, 'apostrophe in text untouched');
assert.deepStrictEqual(parseLlmJson('{’summary’: ’x’}'), { summary: 'x' }, 'curly quotes as delimiters (jsonrepair)');
assert.deepStrictEqual(parseLlmJson('I’m rating them now: {"bravery": 0.4, "greed": 0.7} — hope that helps.'), { bravery: 0.4, greed: 0.7 }, 'JSON inside prose');
assert.deepStrictEqual(parseLlmJson('Here’s the list:\n[1, 2]\nDone.'), [1, 2], 'array inside prose');
assert.throws(() => parseLlmJson('I’m not sure what you want here.'), 'prose alone still throws');
console.log('llmJson selfcheck: OK');
