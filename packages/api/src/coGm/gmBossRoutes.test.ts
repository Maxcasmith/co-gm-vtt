// The boss builder's HTTP side (docs/CO-GM.md, chunk 2c): Price against the whole party or one group, and the game's
// boss library. Price is the only thing that reprices: a saved boss is kept exactly as the GM last priced it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, BOSS_BRICKS, type BossBrick, type Character, type EnemyStatBlock, type GmBossDraft } from 'shared';
import { deleteCampaign, writeCharacter, writeWorldMeta } from '@/storage.ts';
import { savePartyGroups } from '@/partyGroups.ts';
import { poolFor } from '@/dungeon/bossBudget.ts';
import { gmRouter } from '@/coGm/gmRoutes.ts';

const SLUG = '__test-gm-boss-routes__';
const HOST = '127.0.0.1', LAN = '192.168.1.40';
const appFrom = (from: string) => {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
  app.use('/api/campaigns', gmRouter);
  return app;
};
const hero = (id: string, name: string, level: number) => ({
  id, name, level, class: 'Fighter', classes: [{ class: 'Fighter', level }], species: 'Human',
  stats: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, proficiencyBonus: 2, maxHp: 10 + 8 * level,
  inventory: [{ id: 'ls', type: 'weapon', name: 'Longsword', damage: '1d8', damageType: 'Slashing', range: 5, properties: ['versatile', 'martial'], isFinesse: false, attackBonus: 0 }],
  equipment: { mainHand: 'ls' }, spells: [],
}) as unknown as Character;
const bought = (got: Partial<Record<BossBrick, number>> = {}) => ({ ...Object.fromEntries(BOSS_BRICKS.map(b => [b, 0])), ...got }) as Record<BossBrick, number>;
const boss = (extra: Partial<EnemyStatBlock> = {}): EnemyStatBlock => ({
  id: 'b1', name: 'The Gutter Tyrant', hp: 10, ac: 10, cr: 1, speed: 30, isBoss: true,
  stats: { str: 16, dex: 12, con: 14, int: 8, wis: 10, cha: 12 },
  attacks: [{ name: 'Claw', bonus: 3, damage: '1d6+2', damageType: 'Slashing', range: 5 }],
  battlefieldActions: [
    { name: 'Sewer Surge', telegraph: 'It rears back.', shape: 'line', save: 'dex', damage: '2d6', damageType: 'Bludgeoning' },
    { name: 'Rat Tide', telegraph: 'It shrieks.', shape: 'sphere', save: 'con', damage: '2d6', damageType: 'Piercing' },
  ],
  ...extra,
}) as EnemyStatBlock;
const draft = (extra: Partial<GmBossDraft> = {}): GmBossDraft => ({ boss: boss(), bought: bought({ hp: 2, setpiece: 1 }), party: { kind: 'all' }, ...extra });
const price = (d: GmBossDraft, from = HOST) => request(appFrom(from)).post(`/api/campaigns/${SLUG}/gm/bosses/price`).send({ draft: d });

beforeAll(async () => {
  await writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  await writeCharacter(SLUG, 'a', hero('a', 'Aria', 4));
  await writeCharacter(SLUG, 'b', hero('b', 'Bex', 4));
  await writeCharacter(SLUG, 'c', hero('c', 'Cole', 6));
  await savePartyGroups(SLUG, { tracks: ['blue', 'red'], members: { Aria: 'blue', Bex: 'blue', Cole: 'red' }, splits: [] });
});
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('POST /gm/bosses/price', () => {
  it('prices against the whole party: the pool, what was spent, and the boss fitted to what was bought', async () => {
    const res = await price(draft());
    expect(res.status).toBe(200);
    expect(res.body.price.pool).toBe(poolFor([4, 4, 6]));
    expect(res.body.price.partySize).toBe(3);
    expect(res.body.boss.hp).toBe(res.body.price.numbers.hp);
    expect(res.body.boss.battlefieldActions).toHaveLength(1); // one bought
    expect(res.body.boss.build.spare.battlefieldActions).toHaveLength(1); // the other kept
    expect(res.body.boss.cr).toBe(res.body.price.cr);
  });

  it('prices against one group', async () => {
    const res = await price(draft({ party: { kind: 'group', track: 'red' } }));
    expect(res.body.price.pool).toBe(poolFor([6]));
    expect(res.body.price.partySize).toBe(1);
  });

  it('goes past the pool when the GM wants to, and says what is still unwritten', async () => {
    const res = await price(draft({ bought: bought({ setback: 5, setpiece: 4 }) }));
    expect(res.status).toBe(200);
    expect(res.body.price.left).toBeLessThan(0);
    expect(res.body.missing).toMatchObject({ setbacks: 5, setPieces: 2 });
  });

  it('refuses an empty group, a boss with no name, and anyone but the GM', async () => {
    expect((await price(draft({ party: { kind: 'group', track: 'teal' } }))).status).toBe(400);
    expect((await price(draft({ boss: boss({ name: ' ' }) }))).status).toBe(400);
    expect((await price(draft(), LAN)).status).toBe(403);
  });
});

describe('GET /gm/bosses/parties', () => {
  it('lists the groups a boss can be priced against: each current group with anyone in it', async () => {
    const res = await request(appFrom(HOST)).get(`/api/campaigns/${SLUG}/gm/bosses/parties`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ track: 'blue', members: ['Aria', 'Bex'] }, { track: 'red', members: ['Cole'] }]);
    expect((await request(appFrom(LAN)).get(`/api/campaigns/${SLUG}/gm/bosses/parties`)).status).toBe(403);
  });
});

describe('the boss library', () => {
  it('saves a priced boss exactly as sent, lists it, hands it back, and deletes it', async () => {
    const priced = (await price(draft())).body as { boss: EnemyStatBlock };
    const saved = await request(appFrom(HOST)).post(`/api/campaigns/${SLUG}/gm/bosses`).send({ draft: draft({ boss: priced.boss }) });
    expect(saved.status).toBe(200);
    const id = saved.body.id as string;
    const list = await request(appFrom(HOST)).get(`/api/campaigns/${SLUG}/gm/bosses`);
    expect(list.body).toEqual([{ id, name: 'The Gutter Tyrant', cr: priced.boss.cr }]);
    const one = await request(appFrom(HOST)).get(`/api/campaigns/${SLUG}/gm/bosses/${id}`);
    expect(one.body.boss).toEqual({ ...priced.boss, id });
    expect(one.body.bought.hp).toBe(2);
    expect((await request(appFrom(HOST)).delete(`/api/campaigns/${SLUG}/gm/bosses/${id}`)).status).toBe(200);
    expect((await request(appFrom(HOST)).get(`/api/campaigns/${SLUG}/gm/bosses/${id}`)).status).toBe(404);
  });

  it('saving again under its id replaces it', async () => {
    const first = await request(appFrom(HOST)).post(`/api/campaigns/${SLUG}/gm/bosses`).send({ draft: draft() });
    const id = first.body.id as string;
    await request(appFrom(HOST)).post(`/api/campaigns/${SLUG}/gm/bosses`).send({ draft: draft({ boss: boss({ id, name: 'Renamed' }) }) });
    const list = (await request(appFrom(HOST)).get(`/api/campaigns/${SLUG}/gm/bosses`)).body as { id: string; name: string }[];
    expect(list.filter(b => b.id === id).map(b => b.name)).toEqual(['Renamed']);
  });

  it('is the GM\'s only, and refuses an id that would leave its folder', async () => {
    expect((await request(appFrom(LAN)).get(`/api/campaigns/${SLUG}/gm/bosses`)).status).toBe(403);
    expect((await request(appFrom(LAN)).post(`/api/campaigns/${SLUG}/gm/bosses`).send({ draft: draft() })).status).toBe(403);
    expect((await request(appFrom(HOST)).post(`/api/campaigns/${SLUG}/gm/bosses`).send({ draft: draft({ boss: boss({ id: '../x' }) }) })).status).toBe(400);
  });
});
