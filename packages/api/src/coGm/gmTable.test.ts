// The GM at the table: asking a player for a check (the GM then says how it went — no DC), and handing out items and
// coins. Over real sockets on the spell fixture; no model call anywhere.
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { io as connect, type Socket } from 'socket.io-client';
import { AI_GROUPS_OFF, currencyAmount, type CheckRequest, type WorldMeta } from 'shared';
import { aria, bootFixture, idOf, inventoryOf, shutdownFixture, sleep, SLUG } from '@/spells/fixture.ts';
import { getCharacter, getWorldMeta, updateCharacter, writeWorldMeta } from '@/storage.ts';
import { httpServer } from '@/state.ts';
import { stubAdapter } from '@/providers/stub.ts';
import { gmRouter } from '@/coGm/gmRoutes.ts';
import { deleteGmMagicItem, saveGmMagicItem } from '@/storageGmItems.ts';

let url = '';
let original: WorldMeta;
const open: Socket[] = [];
let stubCalls: () => number;
const recaps: { text: string; senderName: string; checkRequests?: CheckRequest[] }[] = [];

async function gmSeat() {
  const s = await new Promise<Socket>((resolve, reject) => {
    const c = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, gm: true }, reconnection: false });
    open.push(c);
    c.on('connect', () => resolve(c));
    c.on('connect_error', reject);
  });
  const refused: string[] = [];
  const lines: { text: string; senderName: string }[] = [];
  s.on('gm:refused', ({ reason }: { reason: string }) => refused.push(reason));
  s.on('chat:message', (m: { text: string; senderName: string }) => lines.push(m));
  s.on('roll:result', (m: { description: string }) => lines.push({ text: m.description, senderName: 'System' }));
  await sleep(300);
  return { s, refused, lines };
}

beforeAll(async () => {
  await bootFixture('cogm-table');
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  original = (await getWorldMeta(SLUG))!;
  aria.on('session:recap', (m: (typeof recaps)[number]) => recaps.push(m));
});
afterAll(async () => { await writeWorldMeta(SLUG, original); await shutdownFixture(); });
beforeEach(async () => {
  recaps.length = 0;
  await writeWorldMeta(SLUG, { ...original, mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  const spies = [vi.spyOn(stubAdapter, 'chat'), vi.spyOn(stubAdapter, 'complete'), vi.spyOn(stubAdapter, 'stream')];
  stubCalls = () => spies.reduce((n, s) => n + s.mock.calls.length, 0);
});
afterEach(() => { for (const s of open.splice(0)) s.close(); vi.restoreAllMocks(); });

describe('gm:check', () => {
  it('asks the player for a skill check, as the Game Master, with no DC', async () => {
    const gm = await gmSeat();
    gm.s.emit('gm:check', { player: 'Aria', skill: 'Perception', type: 'check' });
    await sleep(800);
    const asked = recaps.find(r => r.checkRequests?.length);
    expect(asked?.senderName).toBe('Game Master');
    expect(asked?.text).toMatch(/Aria/);
    expect(asked?.checkRequests).toEqual([{ player: 'Aria', skill: 'Perception', type: 'check' }]);
    expect(gm.refused).toEqual([]);
  });

  it('asks for a saving throw by ability', async () => {
    const gm = await gmSeat();
    gm.s.emit('gm:check', { player: 'Aria', skill: 'Dexterity', type: 'save' });
    await sleep(800);
    expect(recaps.find(r => r.checkRequests?.length)?.checkRequests).toEqual([{ player: 'Aria', skill: 'Dexterity', type: 'save' }]);
  });

  it('the player\'s roll reaches the GM, and no DM answers it', async () => {
    const gm = await gmSeat();
    gm.s.emit('gm:check', { player: 'Aria', skill: 'Perception', type: 'check' });
    await sleep(500);
    aria.emit('roll:check', { campaignId: SLUG, characterId: idOf('Aria'), stat: 'wis', skill: 'Perception' });
    await sleep(3000);
    const roll = gm.lines.find(l => /Perception/.test(l.text));
    expect(roll?.text).toMatch(/^Aria rolls Perception: \d+$/); // the GM says how it went: no DC, no success/failure
    expect(stubCalls()).toBe(0);
  });

  it('a save the GM asked for comes back with no DC either', async () => {
    const gm = await gmSeat();
    gm.s.emit('gm:check', { player: 'Aria', skill: 'Dexterity', type: 'save' });
    await sleep(500);
    aria.emit('roll:save', { campaignId: SLUG, characterId: idOf('Aria'), stat: 'dex' });
    await sleep(3000);
    const roll = gm.lines.find(l => /Dexterity|DEX/i.test(l.text));
    expect(roll).toBeTruthy();
    expect(roll!.text).not.toMatch(/success|failure|DC/i);
    expect(stubCalls()).toBe(0);
  });

  it.each<[string, unknown]>([
    ['a player not in this game', { player: 'Nobody', skill: 'Perception', type: 'check' }],
    ['a skill that doesn\'t exist', { player: 'Aria', skill: 'Juggling', type: 'check' }],
    ['a save on a skill', { player: 'Aria', skill: 'Perception', type: 'save' }],
    ['an unknown kind', { player: 'Aria', skill: 'Perception', type: 'contest' }],
  ])('refuses %s', async (_what, payload) => {
    const gm = await gmSeat();
    gm.s.emit('gm:check', payload as never);
    await sleep(600);
    expect(gm.refused).toHaveLength(1);
    expect(recaps.filter(r => r.checkRequests?.length)).toEqual([]);
  });
});

describe('gm:give', () => {
  beforeEach(() => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, gold: 0, silver: 0, inventory: (c.inventory ?? []).filter(i => i.name !== 'Shortbow' && i.name !== 'Wand of Sparks') })));
  const gold = async () => currencyAmount((await getCharacter(SLUG, idOf('Aria')))!, 'gold');

  it('hands the player a real item from the equipment list, with no model call', async () => {
    const gm = await gmSeat();
    gm.s.emit('gm:give', { player: 'Aria', item: 'Shortbow' });
    await sleep(800);
    const bow = (await inventoryOf()).find(i => i.name === 'Shortbow');
    expect(bow).toBeTruthy();
    expect(bow).toMatchObject({ damage: '1d6' });
    expect(stubCalls()).toBe(0);
    expect(gm.refused).toEqual([]);
  });

  it("hands the player a magic item from the game's library, with its design and full charges", async () => {
    await saveGmMagicItem(SLUG, { id: 'wand-1', design: { name: 'Wand of Sparks', base: { kind: 'wondrous', form: 'wand' }, charges: { max: 3, recharge: 'dawn' }, parts: [{ kind: 'castSpell', spell: 'Fire Bolt', level: 0, cost: 1 }] } });
    const gm = await gmSeat();
    gm.s.emit('gm:give', { player: 'Aria', magicItemId: 'wand-1' });
    await sleep(800);
    expect(gm.refused).toEqual([]);
    const wand = (await inventoryOf()).find(i => i.name === 'Wand of Sparks');
    expect(wand).toMatchObject({ charges: 3, design: { name: 'Wand of Sparks' } });
    gm.s.emit('gm:give', { player: 'Aria', magicItemId: 'nope' });
    await sleep(500);
    expect(gm.refused).toEqual(["That magic item isn't in this game's library"]);
    await deleteGmMagicItem(SLUG, 'wand-1');
  });

  it('hands the player coins of any denomination', async () => {
    const gm = await gmSeat();
    gm.s.emit('gm:give', { player: 'Aria', coins: { gold: 25, silver: 4 } });
    await sleep(800);
    expect(await gold()).toBe(25);
    expect(currencyAmount((await getCharacter(SLUG, idOf('Aria')))!, 'silver')).toBe(4);
  });

  it.each<[string, unknown]>([
    ['nothing', { player: 'Aria' }],
    ['a player not in this game', { player: 'Nobody', coins: { gold: 5 } }],
    ['an item that isn\'t on the list', { player: 'Aria', item: 'Vorpal Spoon' }],
    ['negative gold', { player: 'Aria', coins: { gold: -5 } }],
    ['fractional gold', { player: 'Aria', coins: { gold: 1.5 } }],
    ['a coin that isn\'t one', { player: 'Aria', coins: { doubloon: 5 } }],
    ['no coins at all', { player: 'Aria', coins: {} }],
  ])('refuses %s', async (_what, payload) => {
    const gm = await gmSeat();
    gm.s.emit('gm:give', payload as never);
    await sleep(600);
    expect(gm.refused).toHaveLength(1);
    expect(await gold()).toBe(0);
  });

  it('none of it is something a player socket can do', async () => {
    aria.emit('gm:give' as never, { player: 'Aria', coins: { gold: 500 } } as never);
    aria.emit('gm:check' as never, { player: 'Aria', skill: 'Perception', type: 'check' } as never);
    await sleep(600);
    expect(await gold()).toBe(0);
    expect(recaps.filter(r => r.checkRequests?.length)).toEqual([]);
  });
});

describe('GET /api/campaigns/:id/gm/items', () => {
  const appFrom = (from: string) => {
    const app = express();
    app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
    app.use('/api/campaigns', gmRouter);
    return app;
  };

  it('lists the items the GM can hand out, by name', async () => {
    const res = await request(appFrom('127.0.0.1')).get(`/api/campaigns/${SLUG}/gm/items`);
    expect(res.status).toBe(200);
    const names = (res.body as { name: string }[]).map(i => i.name);
    expect(names).toContain('Shortbow');
    expect(names).toContain('Potion of Healing');
    expect(new Set(names).size).toBe(names.length);
  });

  it('refuses anyone but the GM', async () => {
    expect((await request(appFrom('192.168.1.40')).get(`/api/campaigns/${SLUG}/gm/items`)).status).toBe(403);
  });
});
