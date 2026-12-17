// The boss builder's AI helpers (docs/CO-GM.md, chunk 2c): one call fills one part of the GM's boss, through the same
// prompts the VDM builds its bosses with, behind the game's Dungeons switch. The model is the test stub.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { AI_GROUPS_OFF, BOSS_BRICKS, type BossBrick, type Character, type EnemyStatBlock, type GmBossDraft, type WorldMeta } from 'shared';
import { deleteCampaign, writeCharacter, writeWorldMeta } from '@/storage.ts';
import { gmRouter } from '@/coGm/gmRoutes.ts';
import { stubAdapter } from '@/providers/stub.ts';

const SLUG = '__test-gm-boss-ai__';
const HOST = '127.0.0.1', LAN = '192.168.1.40';
const appFrom = (from: string) => {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
  app.use('/api/campaigns', gmRouter);
  return app;
};
const hero = (id: string, name: string) => ({
  id, name, level: 5, class: 'Fighter', classes: [{ class: 'Fighter', level: 5 }], species: 'Human',
  stats: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, proficiencyBonus: 3, maxHp: 44,
  inventory: [{ id: 'ls', type: 'weapon', name: 'Longsword', damage: '1d8', damageType: 'Slashing', range: 5, properties: ['versatile', 'martial'], isFinesse: false, attackBonus: 0 }],
  equipment: { mainHand: 'ls' }, spells: [],
}) as unknown as Character;
const bought = (got: Partial<Record<BossBrick, number>> = {}) => ({ ...Object.fromEntries(BOSS_BRICKS.map(b => [b, 0])), ...got }) as Record<BossBrick, number>;
const SURGE = { name: 'Sewer Surge', telegraph: 'It rears back.', shape: 'line', save: 'dex', damage: '2d6', damageType: 'Bludgeoning' };
const boss = (extra: Partial<EnemyStatBlock> = {}): EnemyStatBlock => ({
  id: 'b1', name: 'The Gutter Tyrant', hp: 10, ac: 10, cr: 1, speed: 30, isBoss: true, lore: 'A rat king grown fat on the city\'s refuse.',
  stats: { str: 16, dex: 12, con: 14, int: 8, wis: 10, cha: 12 },
  attacks: [{ name: 'Gnawing Bite', bonus: 3, damage: '1d6+2', damageType: 'Piercing', range: 5 }],
  battlefieldActions: [SURGE],
  ...extra,
}) as EnemyStatBlock;
const draft = (extra: Partial<GmBossDraft> = {}): GmBossDraft => ({ boss: boss(), bought: bought({ setpiece: 2 }), party: { kind: 'all' }, ...extra });
const ask = (body: object, from = HOST) => request(appFrom(from)).post(`/api/campaigns/${SLUG}/gm/bosses/ai`).send(body);
const meta = (on: boolean): WorldMeta => ({ id: SLUG, name: SLUG, campaignDir: SLUG, type: 'campaign', mode: 'co-gm', gm: { ai: { ...AI_GROUPS_OFF, dungeons: on }, vdmTagged: false } }) as WorldMeta;

const PIECE = { name: 'Rat Tide', telegraphs: ['It shrieks and the drains boil.'], shape: 'sphere', sizeFt: 15, save: 'con', damage: '2d6', damageType: 'Piercing' };
const LOOT = { name: 'Gutter Crown', base: 'Mace', damage: '1d6', damageType: 'bludgeoning', properties: ['simple'], description: 'A crown of rusted grates on a haft.', extras: ['Rats will not bite its wielder.'], found: 'In the filth lies its crown-mace.' };
/** The stub model, answering each job by what its prompt asks for. */
const answers = (prompt: string): string =>
  prompt.includes("Turn this D&D boss setback into the game's commands") ? JSON.stringify([{ when: 'now', effect: { advantage: true } }, { when: 'on_hit', effect: { bonus_damage: { type: 'Poison' } } }])
    : prompt.includes('"battlefieldActions"') ? JSON.stringify({ battlefieldActions: [PIECE] })
      : prompt.includes('{"loot"') ? JSON.stringify({ loot: LOOT })
        : '{}';

beforeAll(async () => {
  await writeWorldMeta(SLUG, meta(true));
  await writeCharacter(SLUG, 'a', hero('a', 'Aria'));
  await writeCharacter(SLUG, 'b', hero('b', 'Bex'));
});
afterEach(async () => { vi.restoreAllMocks(); await writeWorldMeta(SLUG, meta(true)); });
afterAll(() => deleteCampaign(SLUG).catch(() => {}));

describe('POST /gm/bosses/ai', () => {
  it('asks no model while the game\'s Dungeons switch is off', async () => {
    await writeWorldMeta(SLUG, meta(false));
    const stream = vi.spyOn(stubAdapter, 'stream');
    const res = await ask({ draft: draft(), part: 'setpieces' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Encounters and Bosses/);
    expect(stream).not.toHaveBeenCalled();
  });

  it('writes the set pieces bought and not yet written, beside the GM\'s own', async () => {
    vi.spyOn(stubAdapter, 'stream').mockImplementation(async p => answers(p));
    const res = await ask({ draft: draft(), part: 'setpieces' });
    expect(res.status).toBe(200);
    const pieces = (res.body.boss as EnemyStatBlock).battlefieldActions!;
    expect(pieces.map(p => p.name)).toEqual(['Sewer Surge', 'Rat Tide']);
    expect(pieces[0]).toEqual(SURGE); // the GM's own, untouched until Price
  });

  it('refuses a part with nothing bought left to write', async () => {
    const stream = vi.spyOn(stubAdapter, 'stream');
    const res = await ask({ draft: draft({ bought: bought({ setpiece: 1 }) }), part: 'setpieces' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/buy/i);
    expect(stream).not.toHaveBeenCalled();
  });

  it('turns a setback the GM wrote into the game\'s commands, keeping its words', async () => {
    vi.spyOn(stubAdapter, 'stream').mockImplementation(async p => answers(p));
    const own = { name: 'Plague Frenzy', line: 'The Tyrant gnaws its own tail and foams.', idea: 'It attacks with advantage and its bites carry poison.', commands: [], atHp: 0.4 };
    const res = await ask({ draft: draft({ boss: boss({ setbacks: [own] }), bought: bought({ setback: 1 }) }), part: 'setbacks', index: 0 });
    expect(res.status).toBe(200);
    const [s] = (res.body.boss as EnemyStatBlock).setbacks!;
    expect(s).toMatchObject({ name: own.name, line: own.line, idea: own.idea, atHp: 0.4 });
    expect(s!.commands.length).toBe(2);
  });

  it('needs a setback\'s idea before turning it into commands', async () => {
    const res = await ask({ draft: draft({ boss: boss({ setbacks: [{ name: 'X', line: 'Y', idea: ' ', commands: [] }] }) }), part: 'setbacks', index: 0 });
    expect(res.status).toBe(400);
  });

  it('writes the loot its killer takes', async () => {
    vi.spyOn(stubAdapter, 'stream').mockImplementation(async p => answers(p));
    const res = await ask({ draft: draft(), part: 'loot' });
    expect(res.status).toBe(200);
    expect(res.body.boss.loot).toMatchObject({ name: 'Gutter Crown', damage: '1d6' });
  });

  it('says so when the model gave nothing usable', async () => {
    vi.spyOn(stubAdapter, 'stream').mockResolvedValue('not json');
    const res = await ask({ draft: draft(), part: 'loot' });
    expect(res.status).toBe(400);
  });

  it('is the GM\'s only, and knows its parts', async () => {
    expect((await ask({ draft: draft(), part: 'loot' }, LAN)).status).toBe(403);
    expect((await ask({ draft: draft(), part: 'portrait' })).status).toBe(400);
  });
});
