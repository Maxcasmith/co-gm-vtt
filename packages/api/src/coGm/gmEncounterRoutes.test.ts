// The encounter designer's HTTP side (docs/CO-GM.md, Encounter Design): Price in threat against the fight's purse and
// each unit's own, both scaled by the difficulty; the game's saved encounters; the pre-made monster search and a unit
// type's starting block. The GM's seat only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, BOSS_BRICKS, priceGmUnit, type Character, type GmPartyMeasure, type EnemyStatBlock, type GmEncounter, type GmUnit } from 'shared';
import { deleteCampaign, writeCharacter, writeWorldMeta } from '@/storage.ts';
import { poolFor } from '@/dungeon/bossBudget.ts';
import { DIFFICULTY } from '@/dungeon/encounterBudget.ts';
import { gmRouter } from '@/coGm/gmRoutes.ts';
import { encounterBlocks } from '@/coGm/encounterPrice.ts';
import { rankFor, searchProblem } from '@/coGm/encounterRoutes.ts';

const SLUG = '__test-gm-encounter-routes__';
const HOST = '127.0.0.1', LAN = '192.168.1.40';
const appFrom = (from: string) => {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
  app.use('/api/campaigns', gmRouter);
  return app;
};
const host = () => request(appFrom(HOST));
const hero = (id: string, name: string, level: number) => ({
  id, name, level, class: 'Fighter', classes: [{ class: 'Fighter', level }], species: 'Human',
  stats: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, proficiencyBonus: 2, maxHp: 10 + 8 * level,
  inventory: [{ id: 'ls', type: 'weapon', name: 'Longsword', damage: '1d8', damageType: 'Slashing', range: 5, properties: ['versatile', 'martial'], isFinesse: false, attackBonus: 0 }],
  equipment: { mainHand: 'ls' }, spells: [],
}) as unknown as Character;
const block = (name: string, extra: Partial<EnemyStatBlock> = {}): EnemyStatBlock => ({
  id: name, name, hp: 11, ac: 13, cr: 0.5, speed: 30, size: 'Medium', stats: { str: 12, dex: 14, con: 12, int: 8, wis: 10, cha: 8 },
  attacks: [{ name: 'Spear', bonus: 4, damage: '1d6+2', damageType: 'Piercing', range: 5 }], ...extra,
}) as EnemyStatBlock;
const none = { hp: 0, ac: 0, hit: 0, dmg: 0, actions: 0 };
const unit = (id: string, extra: Partial<GmUnit> = {}): GmUnit => ({ id, count: 1, rank: 'regular', role: 'Infantry', base: block(`Raider ${id}`), upgrades: { ...none }, ...extra });
const encounter = (units: GmUnit[], extra: Partial<GmEncounter> = {}): GmEncounter => ({ id: '', name: 'Ambush at the ford', difficulty: 'high', party: { kind: 'all' }, units, ...extra });
const price = (e: GmEncounter) => host().post(`/api/campaigns/${SLUG}/gm/encounters/price`).send({ encounter: e });

beforeAll(async () => {
  await writeWorldMeta(SLUG, { id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  for (const [id, name] of [['a', 'Aria'], ['b', 'Bex'], ['c', 'Cole'], ['d', 'Dov']]) await writeCharacter(SLUG, id!, hero(id!, name!, 4));
});
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('POST /gm/encounters/price', () => {
  it("puts the fight's purse at the pool times its difficulty, and each unit's beside it", async () => {
    const hard = await price(encounter([unit('u1')]));
    expect(hard.status).toBe(200);
    expect(hard.body.price.budget).toBe(poolFor([4, 4, 4, 4]));
    expect(hard.body.price.partySize).toBe(4);
    const u = hard.body.price.units.u1;
    expect(u.spent).toBeGreaterThan(0);
    expect(u.budget).toBeGreaterThan(0);
    expect(u.next.hp).toBeGreaterThan(0);
    const deadly = await price(encounter([unit('u1')], { difficulty: 'deadly' }));
    expect(deadly.body.price.budget).toBe(Math.round(poolFor([4, 4, 4, 4]) * DIFFICULTY.deadly.mult));
    expect(deadly.body.price.units.u1.budget).toBeGreaterThan(u.budget);
  });

  it('counts action economy: a crowd threatens far more than its count of one', async () => {
    const one = (await price(encounter([unit('u1')]))).body.price;
    const crowd = (await price(encounter([unit('u1', { count: 12 })]))).body.price;
    expect(crowd.spent).toBeGreaterThan(12 * one.spent);
    expect(crowd.lands).not.toBe(one.lands);
  });

  it("buys a unit's bricks out of its own purse, and its written actions are bought too", async () => {
    const plain = (await price(encounter([unit('u1')]))).body.price.units.u1;
    const tough = (await price(encounter([unit('u1', { upgrades: { ...none, hp: 3 } })]))).body.price.units.u1;
    expect(tough.numbers.hp).toBeGreaterThan(plain.numbers.hp);
    expect(tough.spent).toBeGreaterThan(plain.spent);
    const caster = unit('u1', { base: block('Hexer', { actions: [{ id: 'x', kind: 'aoe', name: 'Hex Burst', range: 30, radius: 10, damage: '2d6', saveAbility: 'dex' }] }) });
    expect((await price(encounter([caster]))).body.price.units.u1.spent).toBeGreaterThan(plain.spent);
  });

  it("prices a boss from the boss pool at the encounter's difficulty, and fits it", async () => {
    const bought = { ...Object.fromEntries(BOSS_BRICKS.map(b => [b, 0])), hp: 2 } as Record<typeof BOSS_BRICKS[number], number>;
    const res = await price(encounter([unit('boss', { base: block('The Drowned King'), boss: { bought } })], { difficulty: 'deadly' }));
    expect(res.status).toBe(200);
    expect(res.body.price.units.boss.boss.pool).toBe(Math.round(poolFor([4, 4, 4, 4]) * DIFFICULTY.deadly.mult));
    expect(res.body.bosses.boss.hp).toBe(res.body.price.units.boss.numbers.hp);
  });

  it("refuses what can't be fought, and anyone but the GM", async () => {
    expect((await price(encounter([unit('u1', { count: 0 })]))).status).toBe(400);
    expect((await price(encounter([unit('u1', { count: 2, boss: { bought: Object.fromEntries(BOSS_BRICKS.map(b => [b, 0])) as never } })]))).body.error).toMatch(/one of it/);
    expect((await price(encounter([unit('u1')], { name: ' ' }))).status).toBe(400);
    expect((await price(encounter([unit('u1')], { difficulty: 'none' as never }))).status).toBe(400);
    expect((await request(appFrom(LAN)).post(`/api/campaigns/${SLUG}/gm/encounters/price`).send({ encounter: encounter([unit('u1')]) })).status).toBe(403);
  });
});

describe('a stat sold below what it comes with', () => {
  it('spends less, down to -4 steps (AC: to AC 2), and no further', async () => {
    const plain = (await price(encounter([unit('u1')]))).body.price.units.u1;
    const sold = await price(encounter([unit('u1', { upgrades: { ...none, hp: -4, dmg: -4 } })]));
    expect(sold.status).toBe(200);
    expect(sold.body.price.units.u1.spent).toBeLessThan(plain.spent);
    expect((await price(encounter([unit('u1', { upgrades: { ...none, hp: -5 } })]))).status).toBe(400);
    // AC goes down a point a step until the AC itself is 2.
    const bare = await price(encounter([unit('u1', { upgrades: { ...none, ac: -40 } })]));
    expect(bare.body.price.units.u1.numbers.ac).toBe(2);
    expect((await price(encounter([unit('u1', { upgrades: { ...none, ac: -41 } })]))).status).toBe(400);
    expect((await price(encounter([unit('u1', { upgrades: { ...none, actions: -1 } })]))).status).toBe(400);
  });
});

describe('attacks the GM wrote', () => {
  const blade = (damage: string, extra?: { damage: string; damageType: string }[], bonus = 6) => [{ name: 'Blade', bonus, damage, damageType: 'Slashing', range: 5, ...(extra ? { extra } : {}) }];
  const written = (attacks: EnemyStatBlock['attacks'], multiattack = 1, more: Partial<GmUnit> = {}) =>
    unit('u1', { written: true, attackWeights: { hit: 1, dmg: 1 }, base: block('Raider', { attacks, multiattack }), ...more });
  const priced = async (u: GmUnit) => (await price(encounter([u]))).body.price.units.u1;
  const bricks = { ...Object.fromEntries(BOSS_BRICKS.map(b => [b, 0])), hp: 2 } as never;

  for (const [kind, more] of [['a unit', {}], ['a boss', { boss: { bought: bricks } }]] as [string, Partial<GmUnit>][]) {
    it(`cost ${kind} more for more dice, a second type, a better to-hit or another swing, its budget unmoved`, async () => {
      const base = await priced(written(blade('3d6'), 2, more));
      for (const stronger of [written(blade('6d6'), 2, more), written(blade('3d6', [{ damage: '3d6', damageType: 'Fire' }]), 2, more), written(blade('3d6', undefined, 9), 2, more), written(blade('3d6'), 3, more)]) {
        const p = await priced(stronger);
        expect(p.spent).toBeGreaterThan(base.spent);
        expect(p.budget).toBe(base.budget);
      }
    });
  }

  it('reach the fight as written, whoever it meets; the browser and server agree on the price', async () => {
    const attacks = blade('2d6+3', [{ damage: '1d8', damageType: 'Fire' }]);
    const u = written(attacks, 3), boss = { ...written(attacks, 3, { boss: { bought: bricks } }), id: 'b1' };
    const party = (await host().get(`/api/campaigns/${SLUG}/gm/encounters/party`)).body as GmPartyMeasure;
    const served = (await price(encounter([u, boss]))).body.price.units;
    for (const x of [u, boss]) expect(priceGmUnit(x, party, 'high').spent).toBe(served[x.id].spent);
    for (const level of [1, 12]) {
      const blocks = await encounterBlocks(SLUG, encounter([u, boss]), [hero('x', 'Xan', level)]);
      for (const { block: b } of blocks) expect([b.attacks, b.multiattack]).toEqual([attacks, 3]);
    }
  });

  it("refuses what can't be rolled", async () => {
    const bad = [blade('lots'), blade('99d6'), blade('1d6', [{ damage: '1d6', damageType: 'Cheese' }]), blade('1d6', undefined, 1.5), []];
    for (const attacks of bad) expect((await price(encounter([written(attacks)]))).status).toBe(400);
    expect((await price(encounter([written(blade('1d6'), 11)]))).status).toBe(400);
  });
});

describe('CR', () => {
  const zero = Object.fromEntries(BOSS_BRICKS.map(b => [b, 0]));
  const crs = async (units: GmUnit[]) => { const { units: got } = (await price(encounter(units))).body.price; return units.map(u => got[u.id].cr as number); };
  const climbs = (list: number[]) => { expect([...list].sort((a, b) => a - b)).toEqual(list); expect(list.at(-1)!).toBeGreaterThan(list[0]!); };

  it('climbs with whatever the points go on: HP, AC, actions, or harder written attacks', async () => {
    const act = (i: number) => ({ id: `x${i}`, kind: 'aoe' as const, name: 'Burst', range: 30, radius: 10, damage: '2d6', saveAbility: 'dex' as const });
    climbs(await crs([0, 12, 30].map((hp, i) => unit(`h${i}`, { upgrades: { ...none, hp } }))));
    climbs(await crs([0, 6, 12].map((ac, i) => unit(`a${i}`, { upgrades: { ...none, ac } }))));
    climbs(await crs([0, 1, 3].map(n => unit(`s${n}`, { upgrades: { ...none, hp: 12 }, base: block('Hexer', { actions: Array.from({ length: n }, (_, i) => act(i)) }) }))));
    climbs(await crs(['2d6', '4d6', '8d6'].map((damage, i) => unit(`w${i}`, { written: true, base: block('Raider', { attacks: [{ name: 'Blade', bonus: 6, damage, damageType: 'Slashing', range: 5 }] }) }))));
  });

  it("climbs with a boss's bricks too", async () => {
    const of = (b: string) => crs([0, 8, 20].map((n, i) => unit(`${b}${i}`, { boss: { bought: { ...zero, [b]: n } as never } })));
    for (const b of ['hp', 'ac', 'dmg', 'setback']) climbs(await of(b));
    const hit = await of('hit'); // a hit chance tops out at 95%: it may stay on its rung, never drop
    expect([...hit].sort((a, b) => a - b)).toEqual(hit);
  });

  it('is the one the fight pays XP on', async () => {
    const units = [unit('u1', { upgrades: { ...none, hp: 6, ac: 4 } }), unit('b1', { boss: { bought: { ...zero, hp: 4, ac: 3 } as never } })];
    const chars = ['a', 'b', 'c', 'd'].map(id => hero(id, id, 4));
    expect((await encounterBlocks(SLUG, encounter(units), chars)).map(x => x.block.cr)).toEqual(await crs(units));
  });
});

describe('GET /gm/encounters/party', () => {
  it("measures the party once, and the browser's price of a creature from it is the server's own", async () => {
    const res = await host().get(`/api/campaigns/${SLUG}/gm/encounters/party`);
    expect(res.status).toBe(200);
    const party = res.body as GmPartyMeasure;
    expect(party).toMatchObject({ pool: poolFor([4, 4, 4, 4]), measure: { size: 4 } });
    expect(party.inflicts).toContain('Prone');
    const boss = unit('b1', { boss: { bought: { ...Object.fromEntries(BOSS_BRICKS.map(b => [b, 0])), hp: 2, setback: 1 } as never } });
    const served = (await price(encounter([unit('u1', { upgrades: { ...none, hp: 2 } }), boss]))).body.price.units;
    for (const u of [unit('u1', { upgrades: { ...none, hp: 2 } }), boss]) {
      const live = priceGmUnit(u, party, 'high');
      expect([live.budget, live.spent, live.cr]).toEqual([served[u.id].budget, served[u.id].spent, served[u.id].cr]);
    }
  });

  it("refuses a group with no one in it, and anyone but the GM", async () => {
    expect((await host().get(`/api/campaigns/${SLUG}/gm/encounters/party?track=nobody`)).status).toBe(400);
    expect((await request(appFrom(LAN)).get(`/api/campaigns/${SLUG}/gm/encounters/party`)).status).toBe(403);
  });
});

describe('saved encounters', () => {
  it('saves, lists, reads and deletes', async () => {
    const saved = await host().post(`/api/campaigns/${SLUG}/gm/encounters`).send({ encounter: encounter([unit('u1', { count: 3 }), unit('u2')]) });
    expect(saved.status).toBe(200);
    const id = saved.body.id as string;
    expect((await host().get(`/api/campaigns/${SLUG}/gm/encounters`)).body).toEqual([{ id, name: 'Ambush at the ford', difficulty: 'high', units: 4 }]);
    expect((await host().get(`/api/campaigns/${SLUG}/gm/encounters/${id}`)).body.units).toHaveLength(2);
    await host().delete(`/api/campaigns/${SLUG}/gm/encounters/${id}`);
    expect((await host().get(`/api/campaigns/${SLUG}/gm/encounters/${id}`)).status).toBe(404);
  });
});

describe('the pre-made monster search', () => {
  it('wants 2 to 60 plain characters', async () => {
    expect(searchProblem('g')).toMatch(/at least 2/);
    expect(searchProblem('x'.repeat(61))).toMatch(/Up to 60/);
    expect(searchProblem('gob<script>')).toMatch(/only/);
    expect(searchProblem("goblin's")).toBeNull();
    expect((await host().get(`/api/campaigns/${SLUG}/gm/monsters?q=g`)).status).toBe(400);
  });

  it('answers at most 20, each holding what was typed', async () => {
    const res = await host().get(`/api/campaigns/${SLUG}/gm/monsters?q=an`);
    expect(res.status).toBe(200);
    expect(res.body.length).toBeLessThanOrEqual(20);
    expect((res.body as { name: string }[]).every(h => h.name.toLowerCase().includes('an'))).toBe(true);
  });

  it('starts a pre-made monster at a rank from its CR against the party', () => {
    expect([rankFor(0.25, 4), rankFor(2, 4), rankFor(5, 4)]).toEqual(['minion', 'regular', 'heavy']);
  });
});

describe('a unit type', () => {
  it("gives its starting block, and nothing for a type that isn't one", async () => {
    const res = await host().get(`/api/campaigns/${SLUG}/gm/unit-types/Brute`);
    expect(res.body.base).toMatchObject({ role: 'Brute', name: 'New Brute' });
    expect(res.body.base.tactics.length).toBeGreaterThan(0);
    expect((await host().get(`/api/campaigns/${SLUG}/gm/unit-types/Boss`)).status).toBe(404);
  });
});

describe('a token picture drawn by the AI', () => {
  it("draws nothing while the game's Images switch is off", async () => {
    const res = await host().post(`/api/campaigns/${SLUG}/gm/encounters/portrait`).send({ name: 'Raider', appearance: 'a mud-caked raider', isBoss: false });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Creature Portraits/);
  });
});
