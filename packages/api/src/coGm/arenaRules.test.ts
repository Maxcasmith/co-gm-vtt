// The rules follow the GM's live edits (docs/CO-GM.md, chunk 2b): every rule reads `cells` and entity footprints, and
// the editor compiles into exactly those — erased floor is a wall, a freely placed prop covers by its footprint, a
// light lights, a trap springs.
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { AI_GROUPS_OFF, emitters, type ArenaOp, type WorldMeta } from 'shared';
import { bootFixture, dungeon, fight, idOf, shutdownFixture, sleep, SLUG } from '@/spells/fixture.ts';
import { getWorldMeta, writeWorldMeta } from '@/storage.ts';
import { httpServer } from '@/state.ts';
import { coverAt } from '@/combat/runtime/cover.ts';
import { walkParticipant } from '@/combat/runtime/movement.ts';
import { checkTrapAt } from '@/combat/runtime/traps.ts';

let url = '';
let original: WorldMeta;
let snapshot: string;
let gm: Socket;
const refused: string[] = [];
const edit = async (ops: ArenaOp[]) => { gm.emit('gm:arena:edit', { mapId: dungeon.id, ops }); await sleep(400); };
const base = () => dungeon.layers?.[0]?.id ?? '';
let teardown: (() => void) | undefined;

beforeAll(async () => {
  await bootFixture('arena-rules');
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  original = (await getWorldMeta(SLUG))!;
  snapshot = JSON.stringify(dungeon);
});
afterAll(async () => { await writeWorldMeta(SLUG, original); await shutdownFixture(); });
beforeEach(async () => {
  await writeWorldMeta(SLUG, { ...original, mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  Object.assign(dungeon, JSON.parse(snapshot));
  delete dungeon.layers; delete dungeon.pointLights;
  refused.length = 0;
  gm = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, gm: true }, reconnection: false });
  gm.on('gm:refused', ({ reason }: { reason: string }) => refused.push(reason));
  await new Promise(r => gm.on('connect', r));
});
afterEach(() => { gm.close(); teardown?.(); teardown = undefined; });

const crate = (cover: string, at: { x: number; y: number }): ArenaOp => ({ op: 'place', entity: { id: `crate-${cover}`, type: 'object', name: 'crate', discovered: true, x: 0, y: 0, cover: cover as never, transform: { ...at, w: 1, h: 1, rot: 0 } } });

it('a creature can\'t walk through floor the GM erased', async () => {
  const f = fight({ z1: { gx: 9, gy: 5 } });
  teardown = f.teardown;
  // A wall right across the hall at x = 6, mid-fight.
  await edit([{ op: 'layer:add', id: 'top', name: 'top' }]);
  await edit([{ op: 'erase', layerId: base(), cells: Array.from({ length: dungeon.height }, (_, gy) => ({ gx: 6, gy })) }]);
  expect(refused).toEqual([]);
  const to = await walkParticipant(SLUG, f.z.z1!, { gx: 9, gy: 5 }, 'approach', { gx: 2, gy: 5 }, 30, 5, []);
  expect(to.gx).toBeGreaterThan(6);
});

it('a freely placed prop covers by its footprint: half for a crate, total once it is made solid', async () => {
  const f = fight({ z1: { gx: 9, gy: 5 } });
  teardown = f.teardown;
  const from = { gx: 9, gy: 5 };
  expect(coverAt(SLUG, from, 'Aria')).toBe('none');
  await edit([crate('half', { x: 3, y: 5 })]);
  expect(coverAt(SLUG, from, 'Aria')).toBe('half');
  await edit([{ op: 'update', id: 'crate-half', patch: { cover: 'total' } }]);
  expect(coverAt(SLUG, from, 'Aria')).toBe('total');
  await edit([{ op: 'update', id: 'crate-half', patch: { transform: { x: 3, y: 8, w: 1, h: 1, rot: 0 } } }]);
  expect(coverAt(SLUG, from, 'Aria')).toBe('none'); // moved out of the line
});

it('a placed light, and a prop that gives light, light the map', async () => {
  await edit([{ op: 'light:add', light: { gx: 4, gy: 4, rangeFt: 20 } }, { op: 'place', entity: { id: 'brazier', type: 'object', name: 'brazier', discovered: true, x: 0, y: 0, emission: 15, transform: { x: 8, y: 2, w: 1, h: 1, rot: 0 } } }]);
  expect(emitters(dungeon)).toEqual(expect.arrayContaining([
    expect.objectContaining({ gx: 4, gy: 4, rangeFt: 20 }),
    expect.objectContaining({ rangeFt: 15 }),
  ]));
});

it('a trap placed mid-fight springs on whoever steps on it', async () => {
  const f = fight({ z1: { gx: 9, gy: 5 } });
  teardown = f.teardown;
  await edit([{ op: 'place', entity: { id: 'gate', type: 'trap', name: 'Falling gate', discovered: false, x: 3, y: 5, trap: { kind: 'seal', effects: [] } } }]);
  await checkTrapAt(SLUG, 3, 5, idOf('Aria'), 'Aria', true);
  const trap = dungeon.entities.find(e => e.id === 'gate')!;
  expect(trap.trap?.sprung).toBe(true);
  expect(trap.discovered).toBe(true);
});
