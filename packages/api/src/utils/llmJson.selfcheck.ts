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
assert.deepStrictEqual(parseLlmJson('{"brief":{"character":"A town.\\n\\nDraw":"A fair.","notable":["x"]}}'), { brief: { character: 'A town.', draw: 'A fair.', notable: ['x'] } }, 'a string run into the next key');
assert.deepStrictEqual(parseLlmJson('{"text":"line one\\nline two"}'), { text: 'line one\nline two' }, 'newlines in a string untouched');
assert.deepStrictEqual(parseLlmJson('{"secrets":[{"holders":[{"quest":{"id":"a"}}}]}],"background":"b"}'), { secrets: [{ holders: [{ quest: { id: 'a' } }] }], background: 'b' }, 'one closer too many');
assert.deepStrictEqual(parseLlmJson('{"a":[{"b":1}}],"c":[{"d":2}]"}'), { a: [{ b: 1 }], c: [{ d: 2 }] }, 'a closer too many, and a stray quote at the end');
assert.deepStrictEqual(parseLlmJson('{"text":"a } inside ] a string","n":1}'), { text: 'a } inside ] a string', n: 1 }, 'brackets in a string untouched');
console.log('llmJson selfcheck: OK');
