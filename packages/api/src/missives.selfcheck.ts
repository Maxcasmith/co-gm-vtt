// Runnable check for the missive board's pure parts — `tsx src/missives.selfcheck.ts` from
// packages/api. Board round trip, expiry, reward parsing and payout split, the board-place fallback,
// and that a `concealed` place is never lit in passing or turned up by a hex search.
import assert from 'node:assert';
import { hiddenAt, unrevealedAround, type MapLocation, type WorldMapState } from 'shared';
import { processVdmResponse } from './tag-processor.ts';
import { stubAdapter } from './providers/stub.ts';
import { addressTown, BOARD_TTL_SECS, buildFleshOutPrompt, isStale, paperOf, parseBoard, parseReward, pickBoardPlace, readNotices, renderBoard, rewardShares } from './missives.ts';

const jane = { poster: 'Jane Bloggs', address: '1 Copperdale Court Road', reward: '10sp', text: 'Help wanted — a thief stole my family heirloom.' };
const board = { postedAt: 5000, missives: [jane, { poster: 'Old Tam', address: 'The Mill', reward: 'a favour', text: 'Rats. Big ones.' }] };

assert.deepStrictEqual(parseBoard(renderBoard(board)), board, 'board round-trips');
assert.deepStrictEqual(parseBoard(renderBoard({ postedAt: null, missives: [] })), { postedAt: null, missives: [] }, 'empty board round-trips');
assert.deepStrictEqual(parseBoard(renderBoard({ postedAt: 5000, missives: [] })), { postedAt: 5000, missives: [] }, 'a board emptied by takes stays posted');
assert.deepStrictEqual(parseBoard(null), { postedAt: null, missives: [] });
assert.ok(renderBoard(board).startsWith('## Missive Board'));

assert.strictEqual(isStale(board, 5000 + BOARD_TTL_SECS - 1), false);
assert.strictEqual(isStale(board, 5000 + BOARD_TTL_SECS), true, 'a game day later the notices come down');
assert.strictEqual(isStale({ postedAt: null, missives: [] }, 1e9), false, 'an empty board never expires');

assert.deepStrictEqual(parseReward('10sp'), { text: '10sp', coin: { denom: 'silver', amount: 10 } });
assert.deepStrictEqual(parseReward('12 gold coins'), { text: '12 gold coins', coin: { denom: 'gold', amount: 12 } });
assert.deepStrictEqual(parseReward('a favour'), { text: 'a favour' }, 'non-coin rewards are text only');

assert.deepStrictEqual(rewardShares(10, 3), [4, 3, 3], 'remainder to the first');
assert.deepStrictEqual(rewardShares(10, 1), [10]);
assert.deepStrictEqual(rewardShares(10, 0), []);

assert.strictEqual(pickBoardPlace([{ slug: 'smithy', kind: 'forge' }, { slug: 'swan', kind: 'coaching inn' }]), 'swan');
assert.strictEqual(pickBoardPlace([{ slug: 'smithy', kind: 'forge' }, { slug: 'shrine' }]), 'smithy', 'no likely place: the first');
assert.strictEqual(pickBoardPlace([]), null);

const at = { q: 0, r: 0 };
const place = (extra: Partial<MapLocation>): MapLocation => ({ name: 'x', hex: at, kind: 'site', parent: 'town', known: false, revealed: false, aliases: [], ...extra });
const map = { seed: 's', groupHexes: {}, roads: [], locations: { inn: place({}), addr: place({ concealed: true }) } } as unknown as WorldMapState;
assert.deepStrictEqual(unrevealedAround(map, at), ['inn'], 'a concealed address is not seen in passing');
assert.deepStrictEqual(hiddenAt(map, at), [], 'nor turned up by searching the hex');

const { effects } = await processVdmResponse(
  'You take it down.[[MISSIVE_TAKE:Jane Bloggs|the-stolen-heirloom|The Stolen Heirloom]] She haggles.[[QUEST_REWARD:the-stolen-heirloom|15 silver coins]]',
  stubAdapter);
assert.deepStrictEqual(effects, [
  { type: 'quest_reward', id: 'the-stolen-heirloom', reward: '15 silver coins' },
  { type: 'missive_take', poster: 'Jane Bloggs', id: 'the-stolen-heirloom', name: 'The Stolen Heirloom' },
], 'the missive tags parse');

// The board overlay's page: the headline split off; a notice with none stays whole.
const m = { poster: 'P', address: 'A', reward: '1sp' };
assert.deepStrictEqual(paperOf({ ...m, text: 'LOST — My cat. Come home.' }), { ...m, title: 'LOST', body: 'My cat. Come home.' });
assert.deepStrictEqual(paperOf({ ...m, text: 'Help wanted: rats — big ones.' }), { ...m, title: 'Help wanted: rats', body: 'big ones.' });
assert.deepStrictEqual(paperOf({ ...m, text: 'Rats.' }), { ...m, title: 'Notice', body: 'Rats.' });

// The poster's story is written to the plan's truth, never beside it.
const told = buildFleshOutPrompt('Town', '', { ...m, text: 'Rats.' }, { truth: 'TRUTH-X', wants: 'WANTS-Y' });
assert.ok(told.includes('TRUTH-X') && told.includes('WANTS-Y') && told.includes('keep to it exactly'), 'the plan reaches the poster prompt');
assert.ok(!buildFleshOutPrompt('Town', '', { ...m, text: 'Rats.' }, null).includes('keep to it exactly'), 'no plan: invented freely');

console.log('missives selfcheck ok');

// An address in another town lands in that town's map, under its own name — not the board's town.
const towns = { locations: { reedcross: { name: 'Reedcross', kind: 'settlement' }, 'ivy-rise': { name: 'Ivy Rise', kind: 'settlement' } } } as unknown as Parameters<typeof addressTown>[0];
assert.deepStrictEqual(addressTown(towns, 'the cot by the steps, Ivy Rise', 'reedcross'), { settlement: 'ivy-rise', name: 'the cot by the steps' });
assert.deepStrictEqual(addressTown(towns, 'the cot by the steps (in Ivy Rise)', 'reedcross'), { settlement: 'ivy-rise', name: 'the cot by the steps' });
assert.deepStrictEqual(addressTown(towns, '1 Copperdale Court Road', 'reedcross'), { settlement: 'reedcross', name: '1 Copperdale Court Road' });
assert.deepStrictEqual(addressTown(towns, 'Smith, Baker and Sons', 'reedcross'), { settlement: 'reedcross', name: 'Smith, Baker and Sons' });
console.log('missives address ok');

// A notice posts a town quest as it is, or is a trouble of its own — never a giver's trouble retold.
const posted = { postedAt: 5000, missives: [{ ...jane, quest: 'find-the-heirloom' }] };
assert.deepStrictEqual(parseBoard(renderBoard(posted)), posted, 'a posted quest round-trips');
const townQuest = { id: 'find-the-heirloom', name: 'Find the Heirloom', description: 'A ring is gone.', giver: 'Jane Bloggs', at: 'The Mill' };
const notices = readNotices(JSON.stringify({ missives: [
  { title: 'Ring', body: 'Lost my ring.', poster: 'J. Bloggs', address: 'somewhere', reward: '10sp', quest: 'find-the-heirloom' },
  { title: 'Noise', body: 'Something knocks at night.', poster: 'Jane Bloggs', address: 'The Mill', reward: '5sp', quest: null },
  { title: 'Cat', body: 'Lost cat.', poster: 'Wren', address: 'The Smithy', reward: '2sp', quest: 'no-such-quest' },
] }), [townQuest]);
assert.deepStrictEqual(notices.map(n => [n.poster, n.address, n.quest]), [['Jane Bloggs', 'The Mill', 'find-the-heirloom'], ['Wren', 'The Smithy', undefined]],
  'a posted quest is signed by its giver at their place; a second trouble from that giver is dropped; an unknown id is a new notice');
console.log('missives town quests ok');

// At most one cover, never on a posted town quest; at most two notices post town quests.
const tq = (id: string) => ({ id, name: id, description: 'x', giver: `Giver ${id}`, at: 'The Mill' });
const limited = readNotices(JSON.stringify({ missives: [
  { title: 'A', body: 'a', poster: 'X', address: 'h', reward: '1gp', quest: 'q1', real: 'secret one' },
  { title: 'B', body: 'b', poster: 'X', address: 'h', reward: '1gp', quest: 'q2' },
  { title: 'C', body: 'c', poster: 'X', address: 'h', reward: '1gp', quest: 'q3' },
  { title: 'D', body: 'd', poster: 'Ann', address: 'h', reward: '1gp', real: 'the real job' },
  { title: 'E', body: 'e', poster: 'Bo', address: 'h', reward: '1gp', real: 'another real job' },
] }), [tq('q1'), tq('q2'), tq('q3')]);
assert.deepStrictEqual(limited.map(n => [n.quest ?? n.poster, n.real]), [['q1', undefined], ['q2', undefined], ['Ann', 'the real job'], ['Bo', undefined]],
  'a town quest is never a cover, two town quests at most, one cover at most');
console.log('missives board limits ok');
