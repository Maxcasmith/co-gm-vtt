// Standalone check for room-entry details — `LLM_STUB=1 npx tsx src/dungeon/roomDescription.selfcheck.ts` from packages/api.
// Asserts: a legacy unvisited room's pending is its dressing, a visited one has none; addRoomDetail
// lands in both lists without dropping the seeded dressing, and a witnessed one only in dressing; with no roomDescription provider the
// fallback is description (first entry only) + details; an empty return visit says nothing; the
// ROOM_DETAIL tag parses.
import type { DungeonRoom } from 'shared';
import { addRoomDetail, fallbackRoomText, pendingOf, roomLayout } from './narrateEvents.ts';
import { shapeCuts } from './buildingLayout.ts';
import { describeRoom } from './runtime.ts';
import { processVdmResponse } from '../tag-processor.ts';
import type { StoryProviderAdapter } from '../providers/index.ts';

const fresh: DungeonRoom = { id: 'a', name: 'Root Cellar', x: 0, y: 0, width: 3, height: 3, description: 'A low cellar.', dressing: ['A low hum.', 'Damp earth smell.'] };
if (pendingOf(fresh).join('|') !== 'A low hum.|Damp earth smell.') throw new Error('legacy unvisited room should seed pending from dressing');
if (pendingOf({ ...fresh, visited: true }).length) throw new Error('legacy visited room should have nothing pending');

addRoomDetail(fresh, 'the body of Humming Root', false);
if (fresh.pending?.join('|') !== 'A low hum.|Damp earth smell.|the body of Humming Root') throw new Error(`kill dropped the seeded dressing: ${fresh.pending}`);
if (!fresh.dressing?.includes('the body of Humming Root')) throw new Error('detail missing from dressing (DM floor plan)');
addRoomDetail(fresh, 'a toppled stool', true);
if (fresh.pending?.includes('a toppled stool') || !fresh.dressing?.includes('a toppled stool')) throw new Error('a witnessed detail is dressing only, never re-told');

// Entry empties pending (runtime.ts does this); a return visit with nothing new is silent.
const items = pendingOf(fresh);
fresh.visited = true;
fresh.pending = [];
const first = await describeRoom(fresh, items, true);
if (process.env.LLM_STUB !== '1' && first !== fallbackRoomText(fresh, items, true)) throw new Error('no provider should post the fallback');
if (!first) throw new Error('first entry said nothing');
if (fallbackRoomText(fresh, pendingOf(fresh), false) !== null) throw new Error('empty return visit should be silent');

addRoomDetail(fresh, 'a smashed barrel', false);
if (fallbackRoomText(fresh, pendingOf(fresh), false) !== 'a smashed barrel') throw new Error('return visit should tell only the new detail, no description');

const lit = { ...fresh, description: 'brief', spotlight: ['a sealed door'] };
if (fallbackRoomText(lit, ['dust', 'a sealed door'], true) !== 'a sealed door\nbrief\ndust') throw new Error('fallback should lead with the spotlight');

// The layout line reads each shape off the cells, in any orientation, with its size and sky.
for (const [shape, word] of [['L', 'L-shaped'], ['T', 'T-shaped'], ['Z', 'Z-shaped']] as const) {
  for (let turn = 0; turn < 8; turn++) {
    const cells = Array.from({ length: 9 }, () => new Array<number>(10).fill(0));
    for (let y = 1; y < 8; y++) for (let x = 1; x < 9; x++) cells[y]![x] = 1;
    for (const c of shapeCuts(shape, 8, 7, turn)) for (let y = c.y; y < c.y + c.h; y++) for (let x = c.x; x < c.x + c.w; x++) cells[1 + y]![1 + x] = 0;
    const line = roomLayout({ id: 's', name: 'S', x: 1, y: 1, width: 8, height: 7 }, cells);
    if (!line.startsWith(`large, ${word}`) && !line.startsWith(`modest, ${word}`)) throw new Error(`${shape} turn ${turn} read as: ${line}`);
  }
}
const box = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
for (let y = 1; y < 5; y++) for (let x = 1; x < 5; x++) box[y]![x] = 1;
const boxLine = roomLayout({ id: 'b', name: 'B', x: 1, y: 1, width: 4, height: 4, exposure: 'windowed', material: 'rough-stone' }, box);
if (boxLine !== 'cramped, roughly square; windowed') throw new Error(`box layout: ${boxLine}`);

// Stub adapter: the tag path never calls the model.
const { effects } = await processVdmResponse('x [[ROOM_DETAIL:Bjorn|a smashed barrel]]', { complete: async () => '' } as unknown as StoryProviderAdapter);
const tag = effects.find(e => e.type === 'room_detail');
if (tag?.type !== 'room_detail' || tag.characterName !== 'Bjorn' || tag.detail !== 'a smashed barrel') throw new Error(`ROOM_DETAIL parse: ${JSON.stringify(tag)}`);

console.log('roomDescription selfcheck OK');
process.exit(0);
