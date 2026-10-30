// The dungeon's phase: `tsx src/dungeon/phase.selfcheck.ts` from packages/api. Pure — no model, no storage.
import assert from 'node:assert';
import type { Dungeon, DungeonPhase, RecordedFact, StoryTrigger } from 'shared';
import { advancePhase, phaseAfter, phaseOf } from './phase.ts';
import { dungeonEvents } from './events.ts';

const room = (id: string, phase?: DungeonPhase) => ({ id, name: id, x: 0, y: 0, width: 4, height: 4, ...(phase ? { phase } : {}) });
const dungeon = { id: 'd', name: 'D', rooms: [room('gate', 'entrance'), room('yard', 'entrance'), room('hall'), room('vault', 'challenge')], entities: [] } as unknown as Dungeon;
const entered = (roomId: string): RecordedFact => ({ kind: 'room_entered', roomId, by: 'Ash', at: 0 });
const setback = { id: 's', when: { all: [] }, then: [], note: '', setback: true } as unknown as StoryTrigger;
const seen: string[] = [];
const never = () => false;
dungeonEvents.on('phase_changed', ({ from, to }) => seen.push(`${from}>${to}`));

assert.strictEqual(phaseOf(dungeon), 'entrance', 'a phased dungeon starts at its entrance');
assert.strictEqual(phaseOf({ ...dungeon, rooms: [room('x')] }), undefined, 'one from before phases has none');
assert.strictEqual(phaseAfter(dungeon, entered('yard'), [], never), undefined, 'still inside the way in');
const past = phaseAfter(dungeon, entered('hall'), [], never);
assert.strictEqual(past, 'challenge', 'a room past the entrance — even a passage — means the guardian is behind them');
assert.ok(advancePhase('c', dungeon, past!));
assert.strictEqual(phaseAfter(dungeon, entered('gate'), [], never), undefined, 'walking back out never goes back');
assert.ok(!advancePhase('c', dungeon, 'entrance'), 'never backwards');
assert.strictEqual(phaseAfter(dungeon, entered('vault'), [setback], never), 'setback');
assert.ok(advancePhase('c', dungeon, 'setback'));
assert.strictEqual(phaseAfter(dungeon, entered('vault'), [setback], never), undefined, 'a second setback trigger changes nothing');
// The climax begins when the latest draft's condition is met, and ends on its own end or the boss's fall.
dungeon.climax = { drafts: [{ at: 0, phase: 'setback', concept: 'c', leadUp: 'l', resolution: 'r', begins: { fact: 'room_entered', roomId: 'hall' } }], draftedAtFact: 0 };
const metAll = () => true;
assert.strictEqual(phaseAfter(dungeon, entered('vault'), [], metAll), 'climax');
assert.ok(advancePhase('c', dungeon, 'climax'));
assert.strictEqual(phaseAfter(dungeon, entered('vault'), [], never), undefined, 'nothing ends it yet');
assert.strictEqual(phaseAfter(dungeon, { kind: 'creature_dead', entityId: 'b', boss: true, at: 0 }, [], never), 'reward', 'the boss falling ends it');
dungeon.climax.compiled = { opening: [], ends: { fact: 'room_entered', roomId: 'gate' }, resolution: 'r' };
assert.strictEqual(phaseAfter(dungeon, entered('gate'), [], metAll), 'reward', 'so does its own end');
assert.deepStrictEqual(seen, ['entrance>challenge', 'challenge>setback', 'setback>climax']);

console.log('phase selfcheck: OK — starts at the entrance, opens past it, the setback fires it on, never back.');
