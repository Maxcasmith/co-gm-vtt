// Runnable check for the stream tabs' state — `npx tsx src/components/StreamTabs/planningState.selfcheck.ts`
// from packages/client. Tokens grow their own tab only, tails stay capped, and an ended call's tab goes.
import assert from 'node:assert';
import { applyPlanningEvent, EMPTY_PLANNING } from './planningState.ts';

const stream = (id: number) => ({ id, label: `call ${id}`, chars: 0, expectedChars: 1000, expectedSecs: 60, startedAt: 0 });

let s = applyPlanningEvent(EMPTY_PLANNING, { type: 'start', stream: stream(1) });
s = applyPlanningEvent(s, { type: 'start', stream: stream(2) });
s = applyPlanningEvent(s, { type: 'token', id: 1, chars: 3, text: 'abc' });
s = applyPlanningEvent(s, { type: 'token', id: 2, chars: 800 });
assert.deepStrictEqual(s.streams.map(x => [x.chars, x.tail]), [[3, 'abc'], [800, undefined]], 'each token grows its own call; no text, no tail');

s = applyPlanningEvent(s, { type: 'token', id: 1, chars: 700, text: 'x'.repeat(700) });
assert.strictEqual(s.streams[0]?.tail?.length, 600, 'tail capped');

s = applyPlanningEvent(s, { type: 'end', id: 1 });
assert.deepStrictEqual(s.streams.map(x => x.id), [2], 'ended call closes');

s = applyPlanningEvent(s, { type: 'world', world: { done: 3, total: 10, etaSecs: 90 } });
s = applyPlanningEvent(s, { type: 'snapshot', streams: [], world: null });
assert.deepStrictEqual(s, EMPTY_PLANNING, 'snapshot replaces everything');

console.log('planningState selfcheck passed');
