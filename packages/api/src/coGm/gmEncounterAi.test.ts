// Encounter Design's AI buttons (docs/CO-GM.md): a whole fight or one creature, written as a full-AI roster is and
// bought by its shop; a boss as the VDM buys one, every part written in a row. Behind the Dungeons switch. The model is
// the test stub.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, type Character, type EnemyStatBlock, type GmEncounter, type GmUnit, type WorldMeta } from 'shared';
import { deleteCampaign, writeCharacter, writeWorldMeta } from '@/storage.ts';
import { gmRouter } from '@/coGm/gmRoutes.ts';
import { stubAdapter } from '@/providers/stub.ts';

const SLUG = '__test-gm-encounter-ai__';
const HOST = '127.0.0.1';
const app = express();
app.use(express.json({ limit: '5mb' }));
app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: HOST, configurable: true }); next(); });
app.use('/api/campaigns', gmRouter);
const hero = (id: string, name: string) => ({
  id, name, level: 4, class: 'Fighter', classes: [{ class: 'Fighter', level: 4 }], species: 'Human',
  stats: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, proficiencyBonus: 2, maxHp: 40,
  inventory: [{ id: 'ls', type: 'weapon', name: 'Longsword', damage: '1d8', damageType: 'Slashing', range: 5, properties: ['versatile', 'martial'], isFinesse: false, attackBonus: 0 }],
  equipment: { mainHand: 'ls' }, spells: [],
}) as unknown as Character;
const meta = (on: boolean): WorldMeta => ({ id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: { ...AI_GROUPS_OFF, dungeons: on }, vdmTagged: false } }) as WorldMeta;
const block = (name: string): EnemyStatBlock => ({
  id: name, name, hp: 11, ac: 13, cr: 0.5, speed: 30, size: 'Medium', stats: { str: 12, dex: 14, con: 12, int: 8, wis: 10, cha: 8 },
  attacks: [{ name: 'Spear', bonus: 4, damage: '1d6+2', damageType: 'Piercing', range: 5 }],
}) as EnemyStatBlock;
const draftUnit = (extra: Partial<GmUnit> = {}): GmUnit => ({ id: 'u1', count: 2, rank: 'regular', role: 'Infantry', base: block('New monster'), upgrades: { hp: 0, ac: 0, hit: 0, dmg: 0, actions: 0 }, ...extra });
const encounter = (units: GmUnit[] = []): GmEncounter => ({ id: '', name: '', difficulty: 'high', party: { kind: 'all' }, units });

const variant = (id: string, name: string, roles: string[], rank: string) => ({ id, name, appearance: `A ${name.toLowerCase()} in patched leather.`, creatureType: 'Humanoid', size: 'Medium', roles, rank, side: 'The Reed Bandits' });
/** The stub model: the kinds of enemy for the roster call, nothing usable for anything else (templates and kits fall back). */
const answers = (kinds: object[]) => async (prompt: string) => (prompt.includes('"variants"') ? JSON.stringify({ variants: kinds }) : '{}');

beforeAll(async () => {
  await writeWorldMeta(SLUG, meta(true));
  for (const [id, name] of [['a', 'Aria'], ['b', 'Bex'], ['c', 'Cole'], ['d', 'Dov']]) await writeCharacter(SLUG, id!, hero(id!, name!));
});
afterEach(async () => { vi.restoreAllMocks(); await writeWorldMeta(SLUG, meta(true)); });
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('POST /gm/encounters/ai', () => {
  it("asks no model while the game's Dungeons switch is off", async () => {
    await writeWorldMeta(SLUG, meta(false));
    const stream = vi.spyOn(stubAdapter, 'stream');
    const res = await request(app).post(`/api/campaigns/${SLUG}/gm/encounters/ai`).send({ encounter: encounter(), idea: 'bandits at a river crossing' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Encounters and Bosses/);
    expect(stream).not.toHaveBeenCalled();
  });

  it("writes the fight's kinds from the GM's idea and buys how many of each for the party", async () => {
    const stream = vi.spyOn(stubAdapter, 'stream').mockImplementation(answers([variant('reed-cutter', 'Reed Cutter', ['Infantry'], 'minion'), variant('ford-warden', 'Ford Warden', ['Brute'], 'heavy')]));
    const res = await request(app).post(`/api/campaigns/${SLUG}/gm/encounters/ai`).send({ encounter: encounter(), idea: 'bandits at a river crossing' });
    expect(res.status).toBe(200);
    expect(stream.mock.calls.some(([p]) => p.includes('bandits at a river crossing'))).toBe(true);
    const got = res.body.encounter as GmEncounter;
    expect(got.difficulty).toBe('high');
    expect(got.units.length).toBeGreaterThan(0);
    expect(got.units.every(u => ['Reed Cutter', 'Ford Warden'].includes(u.base.name) && u.count >= 1)).toBe(true);
    expect(got.units.reduce((t, u) => t + u.count, 0)).toBeGreaterThan(1); // a Hard fight for four is more than one body
    // What comes back can be priced and saved as it stands.
    expect((await request(app).post(`/api/campaigns/${SLUG}/gm/encounters/price`).send({ encounter: { ...got, name: 'Ford' } })).status).toBe(200);
  });
});

describe('POST /gm/encounters/ai/unit', () => {
  it('writes one creature in place of the draft, bought up to its own purse', async () => {
    vi.spyOn(stubAdapter, 'stream').mockImplementation(answers([variant('ford-warden', 'Ford Warden', ['Brute'], 'regular')]));
    const res = await request(app).post(`/api/campaigns/${SLUG}/gm/encounters/ai/unit`).send({ encounter: encounter(), unit: draftUnit(), idea: 'the bandit who takes the toll' });
    expect(res.status).toBe(200);
    const u = res.body.unit as GmUnit;
    expect(u).toMatchObject({ id: 'u1', count: 2, role: 'Brute', base: { name: 'Ford Warden' } });
    expect(u.upgrades.hp + u.upgrades.ac + u.upgrades.hit + u.upgrades.dmg).toBeGreaterThan(0);
    const priced = (await request(app).post(`/api/campaigns/${SLUG}/gm/encounters/price`).send({ encounter: { ...encounter([u]), name: 'Ford' } })).body.price.units.u1;
    expect(priced.spent).toBeLessThanOrEqual(priced.budget);
  });

  it('a boss is bought as the VDM buys one, one of it, its parts written in a row', async () => {
    const stream = vi.spyOn(stubAdapter, 'stream').mockImplementation(async () => '{}');
    const res = await request(app).post(`/api/campaigns/${SLUG}/gm/encounters/ai/unit`)
      .send({ encounter: encounter(), unit: draftUnit({ count: 1, base: block('The Toll King'), boss: { bought: {} as never } }), idea: 'the bandit lord of the ford' });
    expect(res.status).toBe(200);
    const u = res.body.unit as GmUnit;
    expect(u.count).toBe(1);
    expect(Object.values(u.boss!.bought).some(n => n > 0)).toBe(true);
    expect(u.boss!.bought.lair).toBe(0); // its room is the GM's to describe
    expect(stream).toHaveBeenCalled();
    expect(u.base.name).toBe('The Toll King');
  });
});
