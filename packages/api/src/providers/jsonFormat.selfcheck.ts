// Check for the forced-schema shape — `tsx src/providers/jsonFormat.selfcheck.ts` from packages/api: every enum and const
// node gets the `type` Kimi insists on, a mixed enum is left as it is.
import assert from 'node:assert';
import { typed } from './jsonFormat.ts';
assert.deepStrictEqual(typed({ type: 'object', properties: { c: { enum: ['a', 'b'] }, k: { const: 'x' }, n: { enum: [1, 2] }, m: { enum: ['a', 1] }, arr: { type: 'array', items: { oneOf: [{ properties: { cmd: { const: 'roll' } } }] } } } }),
  { type: 'object', properties: { c: { enum: ['a', 'b'], type: 'string' }, k: { const: 'x', type: 'string' }, n: { enum: [1, 2], type: 'integer' }, m: { enum: ['a', 1] }, arr: { type: 'array', items: { oneOf: [{ properties: { cmd: { const: 'roll', type: 'string' } } }] } } } });
console.log('jsonFormat selfcheck: OK — enum and const nodes typed, nested ones too.');
