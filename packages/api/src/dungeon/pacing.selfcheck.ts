// Check for the Director's pacing — `tsx src/dungeon/pacing.selfcheck.ts` from packages/api (pure, no storage).
// Castle Black test 2's run replayed in miniature: a fight's end opens a relax window, a SPAWN waits out its cooldown,
// costs its CR from the budget, never brings a second creature by a name already here, and nothing is moved into the
// party's room. Fleeing is never held back.
import assert from 'node:assert';
import type { DirectorCommand, Dungeon } from 'shared';
import { gate, locks, noteDown, noteFightOver, noteHit, noteStoryUsed, pacingLine, PEAK_INTENSITY } from './pacing.ts';

const MIN = 60;
const attendant = (targetCr = 1): DirectorCommand => ({ cmd: 'SPAWN', roomId: 'hall', stance: 'hostile', concept: { name: 'Butler Wight', creatureType: 'Undead', size: 'Medium', targetCr, role: 'Infantry', appearance: '' } });
const dungeon = () => ({
  id: 'cb', name: 'Castle Black', rooms: [], cells: [], width: 0, height: 0, facts: [],
  entities: [{ id: 'pa1', type: 'creature', x: 0, y: 0, name: 'Pale Attendant', discovered: false }],
} as unknown as Dungeon);
const ctx = (now: number, extra: object = {}) => ({ now, partyLevel: 4, ...extra });

// A fight ends: no spawns and no hostile turns for the relax window, but fleeing is fine.
let d = dungeon();
noteFightOver(d, 0);
let r = gate(d, [attendant(), { cmd: 'STANCE', entityId: 'pa1', stance: 'hostile' }, { cmd: 'STANCE', entityId: 'pa1', stance: 'fled' }], ctx(5 * MIN));
assert.deepStrictEqual(r.kept.map(c => c.cmd === 'STANCE' && c.stance), ['fled'], 'relaxing: only the flight goes');
assert(r.refused.every(x => /catching its breath/.test(x.why)), 'refused with the reason');
assert(locks(d, ctx(5 * MIN)).has('SPAWN') && /STANCE hostile/.test(pacingLine(d, ctx(5 * MIN))), 'the prompt is told');

// After it, one SPAWN per reaction; then it cools down for 25 in-world minutes.
r = gate(d, [attendant(), attendant()], ctx(11 * MIN));
assert.deepStrictEqual(r.refused.map(x => x.why), ['one SPAWN per reaction']);
assert(/cooldown/.test(gate(d, [attendant()], ctx(20 * MIN)).refused[0]!.why), 'still cooling down');

// The budget: 4 from when the prompt first read it (minute 5), 1 spent, a point back per 10 minutes — 6 by minute
// 36, so a CR 7 is over it; 7 by 46.
assert(/over the budget of 6/.test(gate(d, [attendant(7)], ctx(36 * MIN)).refused[0]!.why), 'CR over the budget');
assert.strictEqual(gate(d, [attendant(7)], ctx(46 * MIN)).kept.length, 1, 'refilled');
assert(/over the budget of 8/.test(gate(d, [attendant(9)], ctx(500 * MIN)).refused[0]!.why), 'capped at twice the party level');

// A name already in the dungeon is never brought in again — the Director uses the ones there.
d = dungeon();
r = gate(d, [{ ...attendant(), concept: { ...(attendant() as { concept: object }).concept, name: 'pale attendant' } } as DirectorCommand], ctx(0));
assert(/already in the dungeon/.test(r.refused[0]!.why), 'no second Pale Attendant');

// Nothing new happened → no spawn; nothing moved into the party's room, two moves out of sight go together.
assert(/nothing new/.test(gate(dungeon(), [attendant()], ctx(0, { quiet: true })).refused[0]!.why));
r = gate(dungeon(), [{ cmd: 'MOVE', entityId: 'pa1', roomId: 'hall' }, { cmd: 'MOVE', entityId: 'pa2', roomId: 'solar' }, { cmd: 'MOVE', entityId: 'pa3', roomId: 'gallery' }], ctx(0, { partyRooms: new Set(['hall']) }));
assert.deepStrictEqual(r.kept.map(c => c.cmd === 'MOVE' && c.roomId), ['solar', 'gallery'], 'a batch of moves is one reaction');
// A DETAIL showing the one whose MOVE was refused goes with it; one about something else stays.
r = gate(dungeon(), [{ cmd: 'MOVE', entityId: 'pa1', roomId: 'hall' }, { cmd: 'DETAIL', roomId: 'hall', text: 'A pale attendant stands frozen at the threshold.' }, { cmd: 'DETAIL', roomId: 'hall', text: 'Frost creeps over the hearth.' }], ctx(0, { partyRooms: new Set(['hall']) }));
assert.deepStrictEqual(r.kept.map(c => c.cmd === 'DETAIL' && c.text), ['Frost creeps over the hearth.'], 'no phantom attendant');
assert(/Pale Attendant, who couldn't be brought/.test(r.refused.at(-1)!.why));

// Intensity: a player going down and a hard hit put the party at its peak; it decays a point a minute.
d = dungeon();
noteDown(d, 0); noteHit(d, 0, 12, 20);
assert(d.pacing!.intensity >= PEAK_INTENSITY && /at its limit/.test(gate(d, [attendant()], ctx(0)).refused[0]!.why), 'peak');
assert.strictEqual(gate(d, [attendant()], ctx(40 * MIN)).kept.length, 1, 'decayed below the peak');
// A harder fight leaves a longer breather.
d = dungeon(); noteHit(d, 0, 10, 20); noteFightOver(d, 0);
assert.strictEqual(d.pacing!.relaxUntil, 15 * MIN, '10 min + 1 per 10 intensity');
// What a story trigger moved stays put its cooldown out: the Director can't pull it straight back (veyr-c3 2026-11-24:
// the setback brought the demon to the drain, and the Director walked it off again 46 seconds later).
d = dungeon();
noteStoryUsed(d, [{ cmd: 'MOVE', entityId: 'pa1', roomId: 'drain' }], 0);
assert(/cooldown/.test(gate(d, [{ cmd: 'MOVE', entityId: 'pa1', roomId: 'hall' }], ctx(1 * MIN)).refused[0]?.why ?? ''), "a trigger's MOVE starts the cooldown");
assert.strictEqual(gate(d, [{ cmd: 'MOVE', entityId: 'pa1', roomId: 'hall' }], ctx(11 * MIN)).kept.length, 1, 'and it runs out');
console.log('pacing selfcheck: ok');
