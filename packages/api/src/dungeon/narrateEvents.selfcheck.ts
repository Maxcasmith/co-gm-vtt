// Standalone check for narrateEvents — no test framework in this repo, so this is the one runnable
// check: `tsx src/dungeon/narrateEvents.selfcheck.ts` from packages/api.
// Asserts: first-entry fallback text is description + dressing only (no entity roll-call), a bare
// room falls back to null, each entity type produces a
// distinct found-line, loot lists its contents, a hiddenDressing hit reports its text, and a miss
// produces a plain line.
import { capWords, fallbackRoomText, pendingOf, templateSearchResult, templateSearchResults } from './narrateEvents.ts';
import type { Dungeon } from 'shared';

const dungeon: Dungeon = {
  id: 'fixture',
  name: 'Fixture Dungeon',
  width: 14,
  height: 4,
  cells: Array.from({ length: 4 }, () => new Array(14).fill(0)),
  rooms: [
    { id: 'a', name: 'Room A', x: 0, y: 0, width: 3, height: 3, description: 'A low vaulted chamber.', dressing: ['Cracked flagstones underfoot.', 'A toppled bench.'] },
    { id: 'b', name: 'Room B', x: 10, y: 0, width: 3, height: 3 },
  ],
  entities: [
    { id: 'e1', type: 'loot', x: 1, y: 1, name: 'Rusty Key', discovered: true },
    { id: 'e2', type: 'trap', x: 2, y: 2, name: 'Tripwire', discovered: false, hideDC: 15 },
  ],
};

const roomA = dungeon.rooms[0]!;
const roomB = dungeon.rooms[1]!;

// ── room entry ────────────────────────────────────────────────────────────────
const entry = fallbackRoomText(roomA, pendingOf(roomA), true);
// Description and dressing only — never a roll-call of what's in the room, discovered or not.
if (entry !== 'A low vaulted chamber.\nCracked flagstones underfoot.\nA toppled bench.') {
  throw new Error(`unexpected room-entry text:\n${entry}`);
}

if (fallbackRoomText(roomB, pendingOf(roomB), true) !== null) {
  throw new Error('expected null for a room with no description or dressing');
}

// ── search results ────────────────────────────────────────────────────────────
const lines = [
  templateSearchResult('Aria', { id: 'c', type: 'creature', x: 0, y: 0, name: 'Skulking Rat', discovered: true }),
  templateSearchResult('Aria', { id: 'l', type: 'loot', x: 0, y: 0, name: 'Rusty Key', discovered: true }),
  templateSearchResult('Aria', { id: 't', type: 'trap', x: 0, y: 0, name: 'Tripwire', discovered: true }),
  templateSearchResult('Aria', { id: 'o', type: 'object', x: 0, y: 0, name: 'Iron Lever', discovered: true }),
  templateSearchResult('Aria', { id: 'hd', text: 'a scratched tally on the wall', hideDC: 12, discovered: true }),
];
if (new Set(lines).size !== lines.length) throw new Error(`found-lines are not distinct per type:\n${lines.join('\n')}`);
for (const [i, needle] of ['Skulking Rat', 'Rusty Key', 'Tripwire', 'Iron Lever', 'a scratched tally on the wall'].entries()) {
  if (!lines[i]!.includes(needle)) throw new Error(`line ${i} missing "${needle}": ${lines[i]}`);
}
if (!lines[2]!.includes('trap')) throw new Error(`trap line should say it is a trap: ${lines[2]}`);

// Loot with contents says what's inside, so nobody has to ask.
const withContents = templateSearchResult('Aria', { id: 'l2', type: 'loot', x: 0, y: 0, name: 'Tack Locker', discovered: true, contents: ['silver horseshoes', '12 gold pieces'] });
if (withContents !== 'Aria finds Tack Locker: silver horseshoes; 12 gold pieces.') throw new Error(`loot contents not listed: ${withContents}`);

// A whole search names the searcher once: loot under one "finds", the rest as "Also …".
const merged = templateSearchResults('Aria', [
  { id: 'hd', text: 'a scratched tally on the wall', hideDC: 12, discovered: true },
  { id: 'l3', type: 'loot', x: 0, y: 0, name: 'Satchel', discovered: true, contents: ['12 gold pieces (gp)', 'a lantern.'] },
  { id: 'l4', type: 'loot', x: 0, y: 0, name: 'Bell Frame', discovered: true, contents: ['Dawn Bell'] },
]);
// A locked one hides what's in it; a spot named for what it sits by doesn't say that thing twice.
const lockLine = templateSearchResults('Aria', [
  { id: 'l5', type: 'loot', x: 0, y: 0, name: 'Order-lock on the coffin', discovered: true, locked: true, contents: ['Dawn Bell'] },
  { id: 'l6', type: 'loot', x: 0, y: 0, name: 'Beside the order-lock on the coffin', discovered: true, contents: ['Inscription on the order-lock on the coffin'] },
]);
if (lockLine !== 'Aria finds Order-lock on the coffin (locked).\nInscription on the order-lock on the coffin.') throw new Error(`locked / beside lines:\n${lockLine}`);
if (merged !== 'Aria finds Satchel: 12 gold pieces (gp); a lantern.\nBell Frame: Dawn Bell.\nAlso notices a scratched tally on the wall') throw new Error(`search not merged:\n${merged}`);

// Room text keeps whole sentences under the cap, and never drops the first.
if (capWords('One two three. Four five. Six seven eight.', 5) !== 'One two three. Four five.') throw new Error('capWords should stop at a sentence end');
if (capWords('One two three four five six.', 3) !== 'One two three four five six.') throw new Error('capWords should keep the first sentence');

// Miss — rotates over a small fixed set, so assert shape rather than one exact string.
for (let i = 0; i < 30; i++) {
  const miss = templateSearchResult('Aria', null);
  if (!miss.startsWith('Aria ') || !miss.endsWith('.')) throw new Error(`malformed miss line: ${miss}`);
  if (/find[s]? [A-Z]/.test(miss)) throw new Error(`miss line named something: ${miss}`);
}

console.log('narrateEvents selfcheck: OK — room entry concatenates stored facts only, bare rooms template to null, each find type reads distinctly, misses stay empty-handed.');
