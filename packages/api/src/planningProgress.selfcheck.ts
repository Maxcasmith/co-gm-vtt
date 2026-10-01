// Runnable check for the Planning progress hub — `tsx src/planningProgress.selfcheck.ts` from packages/api.
// A late subscriber gets the calls already in flight; events arrive start → tokens → end; withoutText
// strips every scrap of streamed text for viewers who mustn't see it. Calls here fail or stream nothing, so planning-stats.json is never touched.
import assert from 'node:assert';
import type { PlanningEvent } from 'shared';
import type { StoryProviderAdapter } from './providers/index.ts';
import { planningStream, subscribePlanning, withoutText } from './planningProgress.ts';

const SLUG = '__selfcheck-planning__';

let release!: () => void;
const gate = new Promise<void>(r => { release = r; });
const provider = (tokens: string[], fail: boolean): StoryProviderAdapter => ({
  complete: async () => { throw new Error('Planning calls must stream'); },
  stream: async (_p, onToken) => {
    for (const t of tokens) onToken(t);
    await gate;
    if (fail) throw new Error('model down');
    return tokens.join('');
  },
  chat: async () => '', validateKey: async () => true,
});

const early: PlanningEvent[] = [];
const stopEarly = subscribePlanning(SLUG, e => early.push(e));
const failing = planningStream(SLUG, 'regionLore', 'Ashmoor lore', provider(['{"de', 'sign"'], true), 'p').catch(e => e as Error);
const empty = planningStream(SLUG, 'sites', 'Ashmoor sites', provider([], false), 'p');
await new Promise(r => setTimeout(r, 100)); // past the stats load

const late: PlanningEvent[] = [];
const stopLate = subscribePlanning(SLUG, e => late.push(e));
const snap = late[0];
assert.ok(snap?.type === 'snapshot' && snap.streams.length === 2, 'late subscriber sees both calls in flight');
assert.strictEqual(snap.streams.find(s => s.label === 'Ashmoor lore')?.chars, 9, 'with what has arrived so far');
assert.strictEqual(snap.streams.find(s => s.label === 'Ashmoor lore')?.tail, '{"design"', 'tail kept for the create screen');

release();
assert.strictEqual(((await failing) as Error).message, 'model down', 'errors pass through');
assert.strictEqual(await empty, '', 'returns the answer');
subscribePlanning(SLUG, e => assert.ok(e.type === 'snapshot' && !e.streams.length, 'nothing left in flight'))();

const perCall = (id: number) => early.filter(e => (e.type === 'start' ? e.stream.id : 'id' in e ? e.id : null) === id).map(e => e.type);
const idOf = (label: string) => early.flatMap(e => (e.type === 'start' && e.stream.label === label ? [e.stream.id] : []))[0]!;
assert.deepStrictEqual(perCall(idOf('Ashmoor lore')), ['start', 'token', 'token', 'end'], 'start, tokens, end');
assert.deepStrictEqual(perCall(idOf('Ashmoor sites')), ['start', 'end'], 'a silent call still starts and ends');
const token = early.find(e => e.type === 'token')!;
assert.ok(token.type === 'token' && token.text === '{"de', 'token carries its text');
assert.ok(!JSON.stringify([...early, ...late].map(withoutText)).includes('design'), 'withoutText leaves no streamed text');
assert.deepStrictEqual(late.slice(1).map(e => e.type), ['end', 'end'], 'late subscriber gets the rest live');

stopEarly(); stopLate();
console.log('planningProgress selfcheck passed');
