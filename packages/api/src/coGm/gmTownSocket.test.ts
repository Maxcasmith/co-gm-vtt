// The GM's town editor over the socket (docs/CO-GM.md, chunk 4b): the GM asks for a town and gets all of it; an edit
// reaches the GM's seat and the players standing in that town at once — or comes back refused.
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { AI_GROUPS_OFF, type GmPlaceForm, type Hex, type TownMap, type TownState, type WorldMeta } from 'shared';
import { aria, bootFixture, shutdownFixture, sleep, SLUG } from '@/spells/fixture.ts';
import { getWorldMeta, writeWorldMeta } from '@/storage.ts';
import { editTown } from '@/coGm/townEdit.ts';
import { httpServer } from '@/state.ts';
import { saveWorld } from '@/coGm/worldEntities.ts';
import { editWorldMap } from '@/coGm/worldMapEdit.ts';
import { moveParty } from '@/coGm/partyMove.ts';

let url = '';
let original: WorldMeta;
const open: Socket[] = [];
const towns: TownState[] = [];
const hex = (q: number, r: number): Hex => ({ q, r });
const place = (name: string): GmPlaceForm => ({ name, description: '', kind: '', in: '', people: [], dmNotes: '' });

const gmSeat = () => new Promise<Socket>((resolve, reject) => {
  const s = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, gm: true }, reconnection: false });
  open.push(s);
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});

beforeAll(async () => {
  await bootFixture('gm-town');
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  original = (await getWorldMeta(SLUG))!;
  aria.on('town:state', (s: TownState) => towns.push(s));
  await writeWorldMeta(SLUG, { ...original, mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  await saveWorld(SLUG, 'location', { form: place('Ferrytown') });
  await editWorldMap(SLUG, [
    { op: 'paint', hexes: [hex(0, 0), hex(1, 0)], terrain: 'plains' },
    { op: 'pin', slug: 'ferrytown', hex: hex(1, 0), kind: 'settlement', revealed: true },
  ]);
  await moveParty(SLUG, 'blue', { place: 'ferrytown' });
});
afterAll(shutdownFixture);
beforeEach(async () => { await editTown(SLUG, 'ferrytown', [{ op: 'clear' }]); towns.length = 0; });
afterEach(() => { for (const s of open.splice(0)) s.close(); });

describe('gm:town', () => {
  it('sends the GM the whole town, blank before anything is drawn', async () => {
    const gm = await gmSeat();
    const got: Array<{ slug: string; town: TownMap }> = [];
    gm.on('gm:town', (m: { slug: string; town: TownMap }) => got.push(m));
    gm.emit('gm:town:get', { slug: 'ferrytown' });
    await sleep(500);
    expect(got[0]?.slug).toBe('ferrytown');
    expect(got[0]?.town.buildings).toEqual([]);
  });

  it('puts an edit on the GM seat and the players in that town', async () => {
    const gm = await gmSeat();
    const got: Array<{ slug: string; town: TownMap }> = [];
    gm.on('gm:town', (m: { slug: string; town: TownMap }) => got.push(m));
    gm.emit('gm:town:edit', { slug: 'ferrytown', ops: [{ op: 'building', box: { x: 0, y: 0, w: 10, h: 8, a: 0 } }] });
    await sleep(800);
    expect(got.at(-1)?.town.buildings).toHaveLength(1);
    expect(towns.at(-1)?.town?.buildings).toHaveLength(1);
  });

  it('tells the GM no', async () => {
    const gm = await gmSeat();
    const refused: string[] = [];
    gm.on('gm:refused', (r: { reason: string }) => refused.push(r.reason));
    gm.emit('gm:town:edit', { slug: 'ferrytown', ops: [{ op: 'unbuild', at: 3 }] });
    gm.emit('gm:town:get', { slug: 'nowhere' });
    await sleep(500);
    expect(refused.sort()).toEqual(['No such building', "nowhere isn't a town on the map"]);
  });
});
