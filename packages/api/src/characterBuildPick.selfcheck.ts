// npx tsx src/characterBuildPick.selfcheck.ts — the auto-build reply is checked against its lists.
import assert from 'node:assert/strict';
import { validatePicks, type PickDecision } from './characterBuildPick.ts';

const opts = (...names: string[]) => names.map(name => ({ name }));
const decisions: PickDecision[] = [
  { key: 'a', title: 'A', count: 2, options: opts('x', 'y', 'z') },
  { key: 'b', title: 'B', count: 2, options: opts('x', 'y', 'z', 'w') },
  { key: 'gear', title: 'Gear', count: 3, upTo: true, options: opts('sword', 'shield', 'rope') },
];
const out = validatePicks(decisions, { a: ['z', 'nope', 'z'], b: ['z', 'w', 'x'], gear: ['rope'] });
assert.deepEqual(out.a, ['z', 'x']);          // unknown + repeat dropped, short reply topped up from the front
assert.deepEqual(out.b, ['w', 'y']);          // never a name another decision took; capped, then topped up
assert.deepEqual(out.gear, ['rope']);         // "up to" is never topped up
assert.deepEqual(validatePicks(decisions, {}).a, ['x', 'y']); // a failed call still completes the build
console.log('characterBuildPick selfcheck ok');
