// The GM starts a fight: picked creatures (catalogue templates or quick role baselines), a fresh battle room, every
// connected player not already fighting, initiative rolled — and no model call.
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The real catalogue lives in the user's storage: never read or write it here.
const bucket = vi.hoisted(() => ({
  Undead: { Medium: { 'grave-walker': { path: 'x', statBlock: { id: 'grave-walker', name: 'Grave Walker', cr: 0.5, hp: 22, ac: 12, speed: 25, stats: { str: 13, dex: 8, con: 15, int: 3, wis: 6, cha: 5 }, attacks: [{ name: 'Claw', bonus: 3, damage: '1d6+1' }], creatureType: 'Undead', size: 'Medium' } } } },
}));
vi.mock('@/dungeon/creatureCatalogue.ts', async orig => ({ ...(await orig<object>()), readCreatureBucket: async () => bucket }));

import express from 'express';
import request from 'supertest';
import { io as connect, type Socket } from 'socket.io-client';
import { AI_GROUPS_OFF, compileArena, PICKABLE_ROLES, type Dungeon, type GmFightPick, type WorldMeta } from 'shared';
import { aria, bootFixture, idOf, shutdownFixture, sleep, SLUG } from '@/spells/fixture.ts';
import { getCharacter, getWorldMeta, updateCharacter, writeWorldMeta } from '@/storage.ts';
import { fightDungeon, fightOf, httpServer, registerFight, unregisterFight } from '@/state.ts';
import { saveLibraryArena } from '@/storageArenas.ts';
import { deleteGmBoss, saveGmBoss } from '@/storageBosses.ts';
import { deleteGmEncounter, saveGmEncounter } from '@/storageEncounters.ts';
import { Encounter } from '@/domain/encounter.ts';
import { stubAdapter } from '@/providers/stub.ts';
import { gmRouter } from '@/coGm/gmRoutes.ts';

let url = '';
let original: WorldMeta;
const open: Socket[] = [];
let stubCalls: () => number;

const gmSeat = () => new Promise<{ s: Socket; refused: string[] }>((resolve, reject) => {
  const s = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, gm: true }, reconnection: false });
  open.push(s);
  const refused: string[] = [];
  s.on('gm:refused', ({ reason }: { reason: string }) => refused.push(reason));
  s.on('connect', () => resolve({ s, refused }));
  s.on('connect_error', reject);
});
const ariasFight = () => fightOf(SLUG, 'Aria');
async function start(picks: GmFightPick[]) {
  const gm = await gmSeat();
  gm.s.emit('gm:fight:start', { picks });
  for (let t = 0; t < 3000 && !ariasFight() && !gm.refused.length; t += 100) await sleep(100);
  await sleep(300);
  return gm;
}

beforeAll(async () => {
  await bootFixture('cogm-fight');
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  original = (await getWorldMeta(SLUG))!;
});
afterAll(async () => { await writeWorldMeta(SLUG, original); await shutdownFixture(); });
beforeEach(async () => {
  await writeWorldMeta(SLUG, { ...original, mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  const spies = [vi.spyOn(stubAdapter, 'chat'), vi.spyOn(stubAdapter, 'complete'), vi.spyOn(stubAdapter, 'stream')];
  stubCalls = () => spies.reduce((n, s) => n + s.mock.calls.length, 0);
});
afterEach(() => {
  const f = ariasFight();
  if (f) { f.ended = true; unregisterFight(SLUG, f); }
  for (const s of open.splice(0)) s.close();
  vi.restoreAllMocks();
});

describe('gm:fight:start', () => {
  it('starts a fight from role baselines: the connected player is in it, every creature placed, no model call', async () => {
    const gm = await start([{ role: 'Brute', count: 2 }]);
    expect(gm.refused).toEqual([]);
    const f = ariasFight()!;
    expect(f).toBeTruthy();
    const foes = f.enemies;
    expect(foes).toHaveLength(2);
    expect(new Set(foes.map(p => p.id)).size).toBe(2);
    expect(f.findParticipant('fixture-aria')).toBeTruthy();
    expect(stubCalls()).toBe(0);
  });

  it('starts a fight from catalogue templates, numbered when there are several', async () => {
    const gm = await start([{ template: 'Undead/Medium/grave-walker', count: 2 }]);
    expect(gm.refused).toEqual([]);
    const names = ariasFight()!.enemies.map(p => p.name).sort();
    expect(names).toEqual(['Grave Walker 1', 'Grave Walker 2']);
    expect(ariasFight()!.enemies[0]!.creature!.hp).toBe(22);
    expect(stubCalls()).toBe(0);
  });

  it('mixes templates and roles in one fight', async () => {
    await start([{ template: 'Undead/Medium/grave-walker', count: 1 }, { role: 'Ranged', count: 1 }]);
    expect(ariasFight()!.enemies).toHaveLength(2);
    expect(ariasFight()!.enemies.find(p => p.name === 'Grave Walker')).toBeTruthy();
  });

  it("starts a fight with a boss from the game's library, exactly as the GM saved it", async () => {
    const tyrant = { id: 'tyrant', name: 'The Gutter Tyrant', hp: 140, ac: 16, cr: 7, speed: 30, isBoss: true, kitStage: 'built', stats: { str: 18, dex: 12, con: 16, int: 8, wis: 10, cha: 12 }, attacks: [{ name: 'Gnawing Bite', bonus: 7, damage: '2d8+4', damageType: 'Piercing', range: 5 }], multiattack: 2, legendaryActions: 2 };
    await saveGmBoss(SLUG, { boss: tyrant as never, bought: {} as never, party: { kind: 'all' } });
    try {
      const gm = await start([{ bossId: 'tyrant', count: 1 }, { role: 'Brute', count: 1 }]);
      expect(gm.refused).toEqual([]);
      const boss = ariasFight()!.enemies.find(p => p.name === 'The Gutter Tyrant')!;
      expect(boss.creature!.hp).toBe(140);
      expect(boss.creature!.toStatBlock().ac).toBe(16);
      expect(boss.creature!.toStatBlock().isBoss).toBe(true);
      expect(boss.id).not.toBe('tyrant'); // a fresh one each fight
      expect(stubCalls()).toBe(0);
    } finally { await deleteGmBoss(SLUG, 'tyrant'); }
  });

  it('starts a saved encounter: every unit, one per body, fitted for the party — its look and portrait kept', async () => {
    const raider = { id: 'r', name: 'Reed Raider', hp: 999, ac: 30, cr: 1, speed: 30, size: 'Medium', appearance: 'a mud-caked raider', portraitSrc: '/api/campaigns/x/gm/uploads/r.webp', stats: { str: 12, dex: 14, con: 12, int: 8, wis: 10, cha: 8 }, attacks: [{ name: 'Spear', bonus: 4, damage: '1d6+2', damageType: 'Piercing', range: 5 }] };
    await saveGmEncounter(SLUG, { id: 'ford', name: 'Ambush at the ford', difficulty: 'high', party: { kind: 'all' }, units: [
      { id: 'u1', count: 3, rank: 'minion', role: 'Infantry', base: raider as never, upgrades: { hp: 1, ac: 0, hit: 0, dmg: 0, actions: 0 } },
    ] });
    try {
      const gm = await start([{ encounterId: 'ford', count: 1 }]);
      expect(gm.refused).toEqual([]);
      const raiders = ariasFight()!.enemies.filter(p => p.name.startsWith('Reed Raider'));
      expect(raiders.map(r => r.name).sort()).toEqual(['Reed Raider 1', 'Reed Raider 2', 'Reed Raider 3']);
      const sb = raiders[0]!.creature!.toStatBlock();
      expect(sb.hp).toBeLessThan(999); // the engine's numbers, not the ones written
      expect(sb.portraitSrc).toBe(raider.portraitSrc);
      expect(stubCalls()).toBe(0);
    } finally { await deleteGmEncounter(SLUG, 'ford'); }
  });

  it.each<[string, unknown]>([
    ['an encounter not saved', [{ encounterId: 'nowhere', count: 1 }]],
    ['a boss not in the library', [{ bossId: 'nobody', count: 1 }]],
    ['two of one boss', [{ bossId: 'nobody', count: 2 }]],
    ['no picks', []],
    ['an unknown template', [{ template: 'Undead/Medium/nobody', count: 1 }]],
    ['an unknown role', [{ role: 'Boss', count: 1 }]],
    ['a count of 0', [{ role: 'Brute', count: 0 }]],
    ['a fractional count', [{ role: 'Brute', count: 1.5 }]],
    ['too many creatures', [{ role: 'Brute', count: 31 }]],
    ['not a list', 'Brute'],
    ['a malformed bestiary key', [{ template: 'grave-walker', count: 1 }]],
  ])('refuses %s and starts nothing', async (_what, picks) => {
    const gm = await start(picks as GmFightPick[]);
    expect(gm.refused.length).toBe(1);
    expect(ariasFight()).toBeUndefined();
  });

  it('starts on a saved arena: its layout, with everyone placed on its floor, clear of its solid props', async () => {
    // A 12x8 arena whose middle is walled off: floor only in a ring round the edge, and a pillar on it.
    const tiles: Record<string, { theme: string; material: string }> = {};
    for (let gy = 0; gy < 8; gy++) for (let gx = 0; gx < 12; gx++) if (gx < 2 || gx > 9 || gy < 2 || gy > 5) tiles[`${gx},${gy}`] = { theme: 'crypt', material: 'stone' };
    const pillar = { id: 'pillar', type: 'object', name: 'pillar', discovered: true, x: 0, y: 0, cover: 'total', layerId: 'base', transform: { x: 0, y: 0, w: 2, h: 2, rot: 0 } } as Dungeon['entities'][number];
    await saveLibraryArena(SLUG, compileArena({ id: 'ring', name: 'The Ring', width: 12, height: 8, cells: [], rooms: [], entities: [pillar], layers: [{ id: 'base', name: 'Base', tiles }], arena: true } as Dungeon));
    const gm = await gmSeat();
    gm.s.emit('gm:fight:start', { picks: [{ role: 'Brute', count: 3 }], arenaId: 'ring' });
    for (let t = 0; t < 3000 && !ariasFight() && !gm.refused.length; t += 100) await sleep(100);
    await sleep(300);
    expect(gm.refused).toEqual([]);
    const arena = fightDungeon(SLUG, ariasFight()!)!;
    expect(arena.name).toBe('The Ring');
    expect(arena.id).not.toBe('ring'); // a fresh copy: the library one stays as it was
    expect(arena.layers).toHaveLength(1);
    for (const [who, pos] of Object.entries(arena.positions ?? {})) {
      expect(arena.cells[pos.gy]?.[pos.gx], `${who} stands on floor`).toBe(1);
      expect(pos.gx < 2 && pos.gy < 2, `${who} is not inside the pillar`).toBe(false);
    }
    expect(Object.keys(arena.positions ?? {})).toHaveLength(4); // Aria and three brutes
  });

  it('refuses an arena that isn\'t in the library', async () => {
    const gm = await gmSeat();
    gm.s.emit('gm:fight:start', { picks: [{ role: 'Brute', count: 1 }], arenaId: 'nope' });
    await sleep(500);
    expect(gm.refused.at(-1)).toMatch(/no such arena/i);
    expect(ariasFight()).toBeUndefined();
  });

  it('refuses when nobody is free to fight', async () => {
    await start([{ role: 'Brute', count: 1 }]);
    const gm = await start([{ role: 'Brute', count: 1 }]);
    expect(gm.refused).toEqual(['Nobody is connected']);
  });

  it('is not something a player socket can do', async () => {
    aria.emit('gm:fight:start' as never, { picks: [{ role: 'Brute', count: 1 }] } as never);
    await sleep(800);
    expect(ariasFight()).toBeUndefined();
  });
});

describe('GET /api/campaigns/:id/gm/creatures', () => {
  const appFrom = (from: string) => {
    const app = express();
    app.use((req, _res, next) => { Object.defineProperty(req.socket, 'remoteAddress', { value: from, configurable: true }); next(); });
    app.use('/api/campaigns', gmRouter);
    return app;
  };

  it('lists the catalogue templates and the quick roles for the GM', async () => {
    const res = await request(appFrom('127.0.0.1')).get(`/api/campaigns/${SLUG}/gm/creatures`);
    expect(res.status).toBe(200);
    expect(res.body.templates).toEqual([{ key: 'Undead/Medium/grave-walker', name: 'Grave Walker', cr: 0.5, type: 'Undead', size: 'Medium' }]);
    expect(res.body.roles).toEqual([...PICKABLE_ROLES]);
  });

  it('refuses anyone but the GM', async () => {
    const res = await request(appFrom('192.168.1.40')).get(`/api/campaigns/${SLUG}/gm/creatures`);
    expect(res.status).toBe(403);
  });

  it('refuses a full-AI game', async () => {
    await writeWorldMeta(SLUG, original);
    const res = await request(appFrom('127.0.0.1')).get(`/api/campaigns/${SLUG}/gm/creatures`);
    expect(res.status).toBe(403);
  });
});

describe('gm:fight:end', () => {
  const heard = { victory: [] as { xpPerPlayer: number }[], state: [] as boolean[], rewards: [] as string[] };
  beforeAll(() => {
    aria.on('combat:victory', (v: { xpPerPlayer: number }) => heard.victory.push(v));
    aria.on('combat:state', (on: boolean) => heard.state.push(on));
    aria.on('character:reward:update', ({ characterId }: { characterId: string }) => heard.rewards.push(characterId));
  });
  beforeEach(async () => {
    heard.victory.length = 0; heard.state.length = 0; heard.rewards.length = 0;
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, xp: 0 }));
  });
  const xpOf = async () => (await getCharacter(SLUG, idOf('Aria')))!.xp ?? 0;
  const end = async (gm: { s: import('socket.io-client').Socket }, how: unknown) => { gm.s.emit('gm:fight:end', { how } as never); await sleep(1200); };

  it('won: a victory, XP for every enemy as in a full-AI fight', async () => {
    const gm = await start([{ template: 'Undead/Medium/grave-walker', count: 2 }]);
    const f = ariasFight()!;
    await end(gm, 'won');
    expect(f.ended).toBe(true);
    expect(heard.victory.at(-1)?.xpPerPlayer).toBe(200); // two CR 1/2 creatures, 100 XP each, one fighter
    for (let t = 0; t < 3000 && !(await xpOf()); t += 100) await sleep(100);
    expect(await xpOf()).toBe(200);
    expect(gm.refused).toEqual([]);
  });

  it('won with combat narration off: no aftermath, no model call — the GM seat runs tagged with its game', async () => {
    const said: string[] = [];
    const hear = (m: { senderName: string }) => said.push(m.senderName);
    aria.on('chat:message', hear);
    const gm = await start([{ role: 'Brute', count: 1 }]);
    await end(gm, 'won');
    await sleep(7500); // claimVictory writes the aftermath 7s after the win
    aria.off('chat:message', hear);
    expect(said).not.toContain('Virtual DM');
    expect(stubCalls()).toBe(0);
  }, 20_000);

  it('fled: the fight ends, no XP', async () => {
    const gm = await start([{ role: 'Brute', count: 1 }]);
    const f = ariasFight()!;
    await end(gm, 'fled');
    expect(f.ended).toBe(true);
    expect(heard.state.at(-1)).toBe(false);
    expect(heard.victory).toEqual([]);
    expect(await xpOf()).toBe(0);
  });

  it('called off: the fight ends, no XP, no win', async () => {
    const gm = await start([{ role: 'Brute', count: 1 }]);
    const f = ariasFight()!;
    await end(gm, 'off');
    expect(f.ended).toBe(true);
    expect(heard.state.at(-1)).toBe(false);
    expect(heard.victory).toEqual([]);
    expect(await xpOf()).toBe(0);
  });

  it('called off after an API restart: the fight came back from its save, with no fighters yet, and the table is told', async () => {
    const gm = await start([{ role: 'Brute', count: 1 }]);
    const live = ariasFight()!;
    // What connection.ts registers on the first rejoin after a restart: the saved fight, its players only by name.
    const restored = Encounter.fromJSON(JSON.parse(JSON.stringify(live)));
    live.ended = true; unregisterFight(SLUG, live);
    restored.enemiesReady = true;
    registerFight(SLUG, restored);
    heard.state.length = 0;
    await end(gm, 'off');
    expect(restored.ended).toBe(true);
    expect(heard.state.at(-1)).toBe(false);
    expect(gm.refused).toEqual([]);
  });

  it("refuses with no fight on, or an ending it doesn't know", async () => {
    const gm = await gmSeat();
    await end(gm, 'won');
    await start([{ role: 'Brute', count: 1 }]);
    await end(gm, 'surrender');
    expect(gm.refused).toHaveLength(2);
    expect(ariasFight()?.ended).toBe(false);
  });
});

describe('gm:xp', () => {
  beforeEach(() => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, xp: 0 })));
  const xpOf = async () => (await getCharacter(SLUG, idOf('Aria')))!.xp ?? 0;

  it('gives the characters the XP and tells their sheets', async () => {
    const rewards: string[] = [];
    aria.on('character:reward:update', ({ characterId }: { characterId: string }) => rewards.push(characterId));
    const gm = await gmSeat();
    gm.s.emit('gm:xp', { characterIds: [idOf('Aria')], amount: 150 });
    await sleep(800);
    expect(await xpOf()).toBe(150);
    expect(rewards).toContain(idOf('Aria'));
    expect(gm.refused).toEqual([]);
  });

  it.each<[string, unknown]>([
    ['no characters', { characterIds: [], amount: 50 }],
    ['a character not in this game', { characterIds: ['nobody'], amount: 50 }],
    ['nothing', { characterIds: [idOf('Aria')], amount: 0 }],
    ['a negative amount', { characterIds: [idOf('Aria')], amount: -50 }],
    ['a fraction', { characterIds: [idOf('Aria')], amount: 2.5 }],
    ['an absurd amount', { characterIds: [idOf('Aria')], amount: 10_000_000 }],
  ])('refuses %s', async (_what, payload) => {
    const gm = await gmSeat();
    gm.s.emit('gm:xp', payload as never);
    await sleep(600);
    expect(gm.refused).toHaveLength(1);
    expect(await xpOf()).toBe(0);
  });

  it('is not something a player socket can do', async () => {
    aria.emit('gm:xp' as never, { characterIds: [idOf('Aria')], amount: 500 } as never);
    await sleep(600);
    expect(await xpOf()).toBe(0);
  });
});
