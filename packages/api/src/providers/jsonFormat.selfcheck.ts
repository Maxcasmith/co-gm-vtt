// Check for the forced-schema shape — `tsx src/providers/jsonFormat.selfcheck.ts` from packages/api: every enum and const
// node gets the `type` Kimi insists on, a mixed enum is left as it is.
import assert from 'node:assert';
import { typed } from './jsonFormat.ts';
import { classifierSchema } from '../session-processor/actionClassifier.ts';
assert.deepStrictEqual(typed({ type: 'object', properties: { c: { enum: ['a', 'b'] }, k: { const: 'x' }, n: { enum: [1, 2] }, m: { enum: ['a', 1] }, arr: { type: 'array', items: { anyOf: [{ properties: { cmd: { const: 'roll' } } }] } } } }),
  { type: 'object', properties: { c: { enum: ['a', 'b'], type: 'string' }, k: { const: 'x', type: 'string' }, n: { enum: [1, 2], type: 'integer' }, m: { enum: ['a', 1] }, arr: { type: 'array', items: { anyOf: [{ properties: { cmd: { const: 'roll', type: 'string' } } }] } } } });
console.log('jsonFormat selfcheck: OK — enum and const nodes typed, nested ones too.');
// OpenAI strict mode refuses oneOf (2026-10-19): the classifier schema must not use it.
assert.ok(!JSON.stringify(classifierSchema({ here: [], carries: {}, usable: [], speaker: 'x' } as never)).includes('oneOf'));
