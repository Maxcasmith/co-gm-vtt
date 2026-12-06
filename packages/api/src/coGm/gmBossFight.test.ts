// A GM's boss in a fight (docs/CO-GM.md, chunk 2c): its setbacks fire at the HP shares the GM set (an even split when
// unset, as in a full-AI game), and the GM can fire the next one now, any time.
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { AI_GROUPS_OFF, type EnemyStatBlock, type Setback, type WorldMeta } from 'shared';
import { aria, bootFixture, shutdownFixture, sleep, SLUG } from '@/spells/fixture.ts';
import { getWorldMeta, readChatLog, writeWorldMeta } from '@/storage.ts';
import { fightOf, httpServer, unregisterFight } from '@/state.ts';
import { deleteGmBoss, saveGmBoss } from '@/storageBosses.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { stubAdapter } from '@/providers/stub.ts';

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
const setback = (name: string, atHp?: number): Setback => ({
  name, line: `${name}: the Tyrant howls.`, idea: 'It attacks with advantage.', commands: [{ when: 'now', effect: { advantage: true } }], ...(atHp !== undefined ? { atHp } : {}),
});
const tyrant = (setbacks: Setback[]): EnemyStatBlock => ({
  id: 'tyrant', name: 'The Gutter Tyrant', hp: 100, ac: 14, cr: 6, speed: 30, isBoss: true, kitStage: 'built',
  stats: { str: 18, dex: 12, con: 16, int: 8, wis: 10, cha: 12 },
  attacks: [{ name: 'Gnawing Bite', bonus: 7, damage: '2d8+4', damageType: 'Piercing', range: 5 }],
  setbacks, movesets: [{ roles: ['Brute'], actions: [{ id: 'swarm', kind: 'aoe', name: 'Rat Swarm', range: 30, radius: 10, damage: '3d6', damageType: 'Piercing', saveAbility: 'dex', saveDC: 14 }] }],
  build: { pool: 100, refund: 0, bought: {}, party: { size: 1 } },
}) as unknown as EnemyStatBlock;
/** The GM's fight against the Tyrant (with these setbacks), and the GM's seat. */
async function fightTyrant(setbacks: Setback[]) {
  await saveGmBoss(SLUG, { boss: tyrant(setbacks), bought: {} as never, party: { kind: 'all' } });
  const gm = await gmSeat();
  gm.s.emit('gm:fight:start', { picks: [{ bossId: 'tyrant', count: 1 }] });
  for (let t = 0; t < 3000 && !ariasFight() && !gm.refused.length; t += 100) await sleep(100);
  await sleep(300);
  const boss = ariasFight()!.enemies.find(p => p.name === 'The Gutter Tyrant')!;
  return { gm, boss, creature: boss.creature! };
}

beforeAll(async () => {
  await bootFixture('cogm-boss');
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  original = (await getWorldMeta(SLUG))!;
});
afterAll(async () => { await writeWorldMeta(SLUG, original); await shutdownFixture(); });
beforeEach(async () => {
  await writeWorldMeta(SLUG, { ...original, mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged: false } });
  const spies = [vi.spyOn(stubAdapter, 'chat'), vi.spyOn(stubAdapter, 'complete'), vi.spyOn(stubAdapter, 'stream')];
  stubCalls = () => spies.reduce((n, s) => n + s.mock.calls.length, 0);
});
afterEach(async () => {
  const f = ariasFight();
  if (f) { f.ended = true; unregisterFight(SLUG, f); }
  for (const s of open.splice(0)) s.close();
  vi.restoreAllMocks();
  await deleteGmBoss(SLUG, 'tyrant');
});

describe('setbacks at the GM\'s thresholds', () => {
  it('fire at the HP share the GM set, not the even split', async () => {
    const { boss, creature } = await fightTyrant([setback('First Turn', 0.9), setback('Last Stand', 0.2)]);
    await applyDamageToCreature(SLUG, boss.id, 15);
    expect(creature.setbacksFired).toBe(1); // 85 of 100: past 90%, where an even split would wait for two-thirds
    await applyDamageToCreature(SLUG, boss.id, 40);
    expect(creature.setbacksFired).toBe(1); // 45: an even split's second at a third, the GM's at a fifth
    await applyDamageToCreature(SLUG, boss.id, 30);
    expect(creature.setbacksFired).toBe(2);
  });

  it('split evenly when the GM set none, as in a full-AI game', async () => {
    const { boss, creature } = await fightTyrant([setback('First Turn'), setback('Last Stand')]);
    await applyDamageToCreature(SLUG, boss.id, 15);
    expect(creature.setbacksFired).toBe(0);
    await applyDamageToCreature(SLUG, boss.id, 20);
    expect(creature.setbacksFired).toBe(1);
  });
});

describe('gm:boss:setback', () => {
  it('fires the next setback now, at full HP: its line, its commands, its next moveset', async () => {
    const { gm, boss, creature } = await fightTyrant([setback('First Turn', 0.5), setback('Last Stand', 0.2)]);
    gm.s.emit('gm:boss:setback', { id: boss.id });
    await sleep(500);
    expect(gm.refused).toEqual([]);
    expect(creature.setbacksFired).toBe(1);
    expect(creature.currentHp).toBe(100);
    expect((await readChatLog(SLUG)).some(m => m.text === 'First Turn: the Tyrant howls.')).toBe(true);
    expect(creature.actions.some(a => a.name === 'Rat Swarm')).toBe(true);
    // Its threshold is spent: crossing it later fires the next one only when that one's is crossed.
    await applyDamageToCreature(SLUG, boss.id, 60);
    expect(creature.setbacksFired).toBe(1);
    gm.s.emit('gm:boss:setback', { id: boss.id });
    await sleep(500);
    expect(creature.setbacksFired).toBe(2);
    expect(stubCalls()).toBe(0);
  });

  it('refuses when none are left, a creature that isn\'t in a fight, and a player', async () => {
    const { gm, boss, creature } = await fightTyrant([setback('Only Turn')]);
    gm.s.emit('gm:boss:setback', { id: boss.id });
    await sleep(400);
    gm.s.emit('gm:boss:setback', { id: boss.id });
    gm.s.emit('gm:boss:setback', { id: 'nobody' });
    await sleep(400);
    expect(gm.refused).toHaveLength(2);
    aria.emit('gm:boss:setback' as never, { id: boss.id } as never);
    await sleep(300);
    expect(creature.setbacksFired).toBe(1);
  });
});
