// A co-GM game's creature turns belong to the GM: the engine waits for them instead of playing the turn, unless the
// VDM is tagged in. Over real sockets on the spell fixture (a zombie "z1" next to Aria).
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { AI_GROUPS_OFF, type GmCreatureTurn, type WorldMeta } from 'shared';
import { aria, bootFixture, clearWall, dungeon, fight, idOf, shutdownFixture, sleep, SLUG, startRound, swings, withDice, withWall } from '@/spells/fixture.ts';
import { Creature } from '@/domain/creature.ts';
import { registerLegendary } from '@/combat/legendary.ts';
import { getWorldMeta, writeWorldMeta } from '@/storage.ts';
import { getStateEngine, httpServer } from '@/state.ts';
import { stubAdapter } from '@/providers/stub.ts';
import { emitTurn } from '@/combat/runtime/lifecycle.ts';

let url = '';
let original: WorldMeta;
const open: Socket[] = [];
let teardown: (() => void) | undefined;

const dial = (auth: Record<string, unknown>) => new Promise<Socket>((resolve, reject) => {
  const s = connect(url, { transports: ['websocket'], forceNew: true, auth, reconnection: false });
  open.push(s);
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});
const coGm = (vdmTagged = false) => writeWorldMeta(SLUG, { ...original, mode: 'co-gm', gm: { ai: AI_GROUPS_OFF, vdmTagged } });

/** A GM seat that records every gm:turn and refusal it's told. */
async function gmSeat() {
  const s = await dial({ campaignId: SLUG, gm: true });
  const turns: (GmCreatureTurn | null)[] = [];
  const refused: string[] = [];
  s.on('gm:turn', t => turns.push(t));
  s.on('gm:refused', ({ reason }) => refused.push(reason));
  await sleep(300);
  return { s, turns, refused };
}

/** z1 next to Aria, and it's z1's turn: the lifecycle hands it out (combat/runtime/lifecycle.ts emitTurn). */
function zombiesTurn(before?: (f: ReturnType<typeof fight>) => void) {
  const f = fight({ z1: { gx: 3, gy: 5 } });
  teardown = f.teardown;
  before?.(f);
  startRound(f);
  (f.enc as unknown as { _turnIndex: number })._turnIndex = 1;
  emitTurn(SLUG, f.enc);
  return f;
}
const z1Swings = () => swings.filter(s => s.attackerName === 'z1').length;

beforeAll(async () => {
  await bootFixture('cogm-turns');
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  original = (await getWorldMeta(SLUG))!;
});
afterAll(shutdownFixture);
beforeEach(() => { swings.length = 0; });
afterEach(async () => {
  teardown?.(); teardown = undefined;
  for (const s of open.splice(0)) s.close();
  await writeWorldMeta(SLUG, original);
});

describe('whose turn a creature\'s turn is', () => {
  it('co-GM: the creature waits for the GM, and the GM is told it is up', async () => {
    await coGm();
    const gm = await gmSeat();
    const f = zombiesTurn();
    await sleep(2500);
    expect(z1Swings()).toBe(0);
    expect(f.enc.currentActor?.id).toBe('z1');
    expect(gm.turns.at(-1)).toEqual({ id: 'z1', name: 'z1', movementLeftFt: 30, actionUsed: false, swingsLeft: 0, recharging: [] });
  });

  it('co-GM with the VDM tagged in: the engine plays it, as in a full-AI game', async () => {
    await coGm(true);
    const f = zombiesTurn();
    for (let t = 0; t < 6000 && !z1Swings(); t += 250) await sleep(250);
    expect(z1Swings()).toBeGreaterThan(0);
    await sleep(1500);
    expect(f.enc.currentActor?.id).not.toBe('z1');
  });

  it('tagging the VDM in hands a waiting turn straight to the engine', async () => {
    await coGm();
    const gm = await gmSeat();
    zombiesTurn();
    await sleep(1500);
    expect(z1Swings()).toBe(0);
    gm.s.emit('gm:tag', { vdmTagged: true });
    for (let t = 0; t < 6000 && !z1Swings(); t += 250) await sleep(250);
    expect(z1Swings()).toBeGreaterThan(0);
    expect(gm.turns.at(-1)).toBeNull();
  });

  it('full AI: unchanged, the engine plays it', async () => {
    zombiesTurn();
    for (let t = 0; t < 6000 && !z1Swings(); t += 250) await sleep(250);
    expect(z1Swings()).toBeGreaterThan(0);
  });

  it('co-GM: a player\'s own summon is not the GM\'s to run', async () => {
    await coGm();
    const gm = await gmSeat();
    const f = zombiesTurn();
    const z1 = f.enc.findParticipant('z1')!;
    z1.ownerId = 'fixture-aria';
    emitTurn(SLUG, f.enc);
    await sleep(1500);
    expect(gm.turns.filter(t => t?.id === 'z1').length).toBeLessThanOrEqual(1); // only the first, ownerless hand-out
  });
});

/** A co-GM game, a GM seat, and z1's turn waiting on it. */
async function gmRunning(before?: (f: ReturnType<typeof fight>) => void) {
  await coGm();
  const gm = await gmSeat();
  const f = zombiesTurn(before);
  for (let t = 0; t < 3000 && gm.turns.at(-1)?.id !== 'z1'; t += 100) await sleep(100);
  /** Sends one request and waits for the GM's answer (a new gm:turn or a refusal). */
  const send = async (event: string, payload?: unknown) => {
    const before = gm.turns.length + gm.refused.length;
    gm.s.emit(event as never, payload as never);
    for (let t = 0; t < 4000 && gm.turns.length + gm.refused.length === before; t += 50) await sleep(50);
    await sleep(150);
  };
  return { gm, f, send, last: () => gm.turns.at(-1) };
}
const z1At = () => dungeon.positions!.z1;

describe('gm:creature:move', () => {
  // Out of Aria's reach, so walking off doesn't stop to offer her an Opportunity Attack.
  const apart = (f: ReturnType<typeof fight>) => { void f; dungeon.positions!.z1 = { gx: 5, gy: 7 }; };
  afterEach(() => { dungeon.positions!.z1 = { gx: 3, gy: 5 }; });

  it('walks it to the cell and takes the feet off its turn', async () => {
    const { send, last, gm } = await gmRunning(apart);
    await send('gm:creature:move', { id: 'z1', gx: 7, gy: 7 });
    expect(gm.refused).toEqual([]);
    expect(z1At()).toEqual({ gx: 7, gy: 7 });
    expect(last()?.movementLeftFt).toBe(20);
  });

  it('walks only as far as its speed has left', async () => {
    const { send, last } = await gmRunning(apart);
    await send('gm:creature:move', { id: 'z1', gx: 7, gy: 7 });
    await send('gm:creature:move', { id: 'z1', gx: 13, gy: 7 });
    expect(z1At()).toEqual({ gx: 11, gy: 7 });
    expect(last()?.movementLeftFt).toBe(0);
  });

  it('refuses a wall, a cell off the map, or a taken cell', async () => {
    const { send, gm } = await gmRunning(apart);
    withWall([[6, 6]]);
    try {
      await send('gm:creature:move', { id: 'z1', gx: 6, gy: 6 });
      await send('gm:creature:move', { id: 'z1', gx: 99, gy: 5 });
      await send('gm:creature:move', { id: 'z1', gx: 2, gy: 5 }); // Aria stands there
    } finally { clearWall([[6, 6]]); }
    expect(gm.refused).toHaveLength(3);
    expect(z1At()).toEqual({ gx: 5, gy: 7 });
  });

  it("refuses a creature whose turn it isn't", async () => {
    const { send, gm } = await gmRunning(apart);
    await send('gm:creature:move', { id: 'nobody', gx: 7, gy: 7 });
    expect(gm.refused).toHaveLength(1);
  });
});

describe('gm:creature:attack', () => {
  afterEach(() => { dungeon.positions!.z1 = { gx: 3, gy: 5 }; });

  it('swings at a target in reach, and spends its action', async () => {
    const { send, last, gm } = await gmRunning();
    await send('gm:creature:attack', { id: 'z1', attack: 0, targetId: 'fixture-aria' });
    expect(gm.refused).toEqual([]);
    expect(z1Swings()).toBe(1);
    expect(last()).toMatchObject({ actionUsed: true, swingsLeft: 0 });
    await send('gm:creature:attack', { id: 'z1', attack: 0, targetId: 'fixture-aria' });
    expect(gm.refused).toHaveLength(1);
    expect(z1Swings()).toBe(1);
  });

  it('multiattack: every swing it has, then no more', async () => {
    const { send, last, gm } = await gmRunning(f => { f.z.z1!.creature!.multiattack = 2; });
    await send('gm:creature:attack', { id: 'z1', attack: 0, targetId: 'fixture-aria' });
    expect(last()).toMatchObject({ actionUsed: true, swingsLeft: 1 });
    await send('gm:creature:attack', { id: 'z1', attack: 0, targetId: 'fixture-aria' });
    expect(last()).toMatchObject({ swingsLeft: 0 });
    await send('gm:creature:attack', { id: 'z1', attack: 0, targetId: 'fixture-aria' });
    expect(z1Swings()).toBe(2);
    expect(gm.refused).toHaveLength(1);
  });

  it('refuses a target out of reach, an attack it hasn\'t got, or a target that isn\'t in the fight', async () => {
    const { send, gm } = await gmRunning(() => { dungeon.positions!.z1 = { gx: 6, gy: 5 }; });
    await send('gm:creature:attack', { id: 'z1', attack: 0, targetId: 'fixture-aria' });
    await send('gm:creature:attack', { id: 'z1', attack: 7, targetId: 'fixture-aria' });
    await send('gm:creature:attack', { id: 'z1', attack: 0, targetId: 'nobody' });
    expect(gm.refused).toHaveLength(3);
    expect(z1Swings()).toBe(0);
  });
});

describe('gm:creature:action', () => {
  const burst = { id: 'burst', kind: 'aoe', name: 'Burst', range: 30, radius: 10, damage: '1d4', saveAbility: 'dex', saveDC: 10, recharge: 6 } as const;

  it('uses a special action, spends its action, and a recharge one is spent until it rolls back', async () => {
    const { send, last, gm } = await gmRunning(f => { f.z.z1!.creature!.actions = [structuredClone(burst)] as never; });
    await send('gm:creature:action', { id: 'z1', actionId: 'burst', targetId: 'fixture-aria' });
    expect(gm.refused).toEqual([]);
    expect(last()).toMatchObject({ actionUsed: true, recharging: ['burst'] });
    await send('gm:creature:attack', { id: 'z1', attack: 0, targetId: 'fixture-aria' });
    expect(gm.refused).toHaveLength(1); // its action is gone
  });

  it('refuses one that is still recharging, or one it hasn\'t got', async () => {
    const { send, gm } = await gmRunning(f => {
      f.z.z1!.creature!.actions = [structuredClone(burst)] as never;
      f.z.z1!.creature!.spentActions.add('burst');
      f.z.z1!.creature!.rechargeActions = () => {}; // its d6 never comes up
    });
    await send('gm:creature:action', { id: 'z1', actionId: 'burst', targetId: 'fixture-aria' });
    await send('gm:creature:action', { id: 'z1', actionId: 'nothing', targetId: 'fixture-aria' });
    expect(gm.refused).toHaveLength(2);
  });
});

describe('gm:creature:auto and gm:turn:end', () => {
  it('Auto: the engine plays the rest of its turn and passes it on, with no model call while AI is off', async () => {
    const spies = [vi.spyOn(stubAdapter, 'chat'), vi.spyOn(stubAdapter, 'complete'), vi.spyOn(stubAdapter, 'stream')];
    const { send, f, gm } = await gmRunning();
    gm.s.emit('gm:creature:auto', { id: 'z1' });
    for (let t = 0; t < 6000 && !z1Swings(); t += 250) await sleep(250);
    expect(z1Swings()).toBeGreaterThan(0);
    await sleep(1500);
    expect(f.enc.currentActor?.id).not.toBe('z1');
    expect(spies.reduce((n, sp) => n + sp.mock.calls.length, 0)).toBe(0);
    for (const sp of spies) sp.mockRestore();
    void send;
  });

  it('End turn: the turn passes on and nothing waits on the GM', async () => {
    const { send, f, last } = await gmRunning();
    await send('gm:turn:end');
    expect(f.enc.currentActor?.id).not.toBe('z1');
    expect(last()).toBeNull();
    expect(z1Swings()).toBe(0);
  });

  it('none of it is something a player socket can do', async () => {
    const { f } = await gmRunning();
    aria.emit('gm:creature:attack' as never, { id: 'z1', attack: 0, targetId: 'fixture-aria' } as never);
    aria.emit('gm:turn:end' as never);
    await sleep(800);
    expect(z1Swings()).toBe(0);
    expect(f.enc.currentActor?.id).toBe('z1');
  });
});

/** A GM seat that records every event from the moment it connects — the sit-down snapshot comes straight away. */
async function listenFromConnect() {
  const seen = new Map<string, unknown[]>();
  const s = connect(url, { transports: ['websocket'], forceNew: true, auth: { campaignId: SLUG, gm: true }, reconnection: false });
  open.push(s);
  s.onAny((event: string, ...args: unknown[]) => seen.set(event, [...(seen.get(event) ?? []), args[0]]));
  await new Promise<void>((resolve, reject) => { s.on('connect', () => resolve()); s.on('connect_error', reject); });
  return seen;
}

describe('a GM who sits down mid-fight', () => {
  it('is handed the fight: the map, where everyone stands, the turn order, the stat blocks and the waiting turn', async () => {
    await coGm();
    zombiesTurn();
    await sleep(500);
    const seen = await listenFromConnect();
    await sleep(1000);
    expect(seen.has('dungeon:loaded')).toBe(true);
    const moved = (seen.get('token:moved') ?? []) as { tokenId: string; gx: number; gy: number }[];
    expect(moved).toContainEqual(expect.objectContaining({ tokenId: 'z1', gx: 3, gy: 5 }));
    expect(moved.some(m => m.tokenId === 'Aria')).toBe(true);
    expect(seen.get('combat:state')?.at(-1)).toBe(true);
    expect((seen.get('combat:turn:order')?.at(-1) as { id: string }[]).map(e => e.id)).toContain('z1');
    expect(seen.has('encounter:ready')).toBe(true);
    expect(seen.get('gm:turn')?.at(-1)).toMatchObject({ id: 'z1' });
  });

  it('with no fight on, is told there is none', async () => {
    await coGm();
    const seen = await listenFromConnect();
    await sleep(800);
    // Said outright: a GM reconnecting after the fight ended (the API restarted) must drop the fight it still shows.
    expect(seen.get('combat:state')?.at(-1)).toBe(false);
    expect(seen.has('combat:turn:order')).toBe(false);
  });
});

describe('gm:creature:setpiece', () => {
  const SLAM = { name: 'Grave Slam', telegraph: 'It raises both fists.', telegraphs: ['Its fists climb over its head.'], shape: 'sphere', sizeFt: 10, save: 'dex', damage: '6d6', damageType: 'Bludgeoning', dc: 13, halfOnSave: true } as const; // rests 2 turns (battlefieldCooldown)
  const armed = (f: ReturnType<typeof fight>) => { f.enc.findCreature('z1')!.battlefieldActions = [{ ...SLAM, telegraphs: [...SLAM.telegraphs] }]; };
  const z1 = (f: ReturnType<typeof fight>) => f.enc.findCreature('z1')!;

  it("the GM's sheet lists its set pieces", async () => {
    const { last } = await gmRunning(armed);
    expect(last()).toMatchObject({ setPieces: [{ name: 'Grave Slam', telegraph: 'It raises both fists.' }] });
    expect(last()!.readied).toBeUndefined();
  });

  it('readies one over whoever it can catch from where it stands, without spending its action', async () => {
    const { send, last, f, gm } = await gmRunning(armed);
    await send('gm:creature:setpiece', { id: 'z1', name: 'Grave Slam' });
    expect(gm.refused).toEqual([]);
    expect(z1(f).battlefield.pending?.name).toBe('Grave Slam');
    expect(z1(f).battlefield.pending?.cells).toContainEqual({ gx: 2, gy: 5 }); // Aria's cell
    expect(last()).toMatchObject({ readied: 'Grave Slam', actionUsed: false });
    expect(dungeon.positions!.z1).toEqual({ gx: 3, gy: 5 }); // the GM moves it, not the engine
  });

  it("refuses a second this turn, one it hasn't got, and one still resting", async () => {
    const { send, f, gm } = await gmRunning(armed);
    await send('gm:creature:setpiece', { id: 'z1', name: 'Nope' });
    z1(f).battlefield.cooldown = 2;
    await send('gm:creature:setpiece', { id: 'z1', name: 'Grave Slam' });
    z1(f).battlefield.cooldown = 0;
    await send('gm:creature:setpiece', { id: 'z1', name: 'Grave Slam' });
    await send('gm:creature:setpiece', { id: 'z1', name: 'Grave Slam' });
    expect(gm.refused).toHaveLength(3);
  });

  it('lands at the start of its next turn, then rests', async () => {
    const { send, f } = await gmRunning(armed);
    await send('gm:creature:setpiece', { id: 'z1', name: 'Grave Slam' });
    await send('gm:turn:end');
    (f.enc as unknown as { _turnIndex: number })._turnIndex = 1;
    emitTurn(SLUG, f.enc);
    for (let t = 0; t < 4000 && z1(f).battlefield.pending; t += 100) await sleep(100);
    await sleep(300);
    expect(z1(f).battlefield.pending).toBeUndefined();
    expect(z1(f).battlefield.cooldown).toBe(2);
  });

  it('a turn the GM ends counts toward its rest', async () => {
    const { send, f } = await gmRunning(armed);
    z1(f).battlefield.cooldown = 2;
    await send('gm:turn:end');
    expect(z1(f).battlefield.cooldown).toBe(1);
  });
});

describe('gm:creature:legendary', () => {
  const BREATH = { id: 'breath', kind: 'aoe', name: 'Grave Breath', range: 30, radius: 10, damage: '2d6', damageType: 'Necrotic', saveAbility: 'con', saveDC: 30, recharge: 5 };
  /** z1 as a boss with legendary actions, during Aria's turn. */
  async function bossOnAriasTurn(at = { gx: 3, gy: 5 }) {
    await coGm();
    const gm = await gmSeat();
    const f = fight({ z1: at });
    teardown = f.teardown;
    const p = f.z.z1!;
    p.creature = Creature.from({ ...p.creature!.toStatBlock(), isBoss: true, role: 'Boss', legendaryActions: 2, actions: [BREATH] } as never);
    registerLegendary(SLUG, p);
    const send = async (payload: unknown) => { gm.s.emit('gm:creature:legendary' as never, payload as never); await sleep(300); };
    return { gm, f, boss: p.creature!, send };
  }
  const ariasTurnEnds = () => getStateEngine(SLUG).trigger('afterTurn', { participantId: idOf('Aria'), participantName: 'Aria', isPlayer: true, round: 1 });

  it('runs the option the GM queued after the current turn, in place of the engine\'s pick', async () => {
    const { gm, boss, send } = await bossOnAriasTurn();
    await send({ id: 'z1', option: 'cast', targetId: idOf('Aria') });
    expect(gm.refused).toEqual([]);
    await ariasTurnEnds(); // beside her, the engine would strike
    expect([...boss.legendary.used]).toEqual(['cast']);
    expect(boss.spentActions.has('breath')).toBe(true);
    expect(boss.legendary.queued).toBeUndefined();
  });

  it('a queued move closes on the hero the GM picked', async () => {
    const { boss, send } = await bossOnAriasTurn({ gx: 7, gy: 5 });
    await send({ id: 'z1', option: 'move', targetId: idOf('Aria') });
    await ariasTurnEnds();
    expect([...boss.legendary.used]).toEqual(['move']);
    expect(dungeon.positions!.z1!.gx).toBeLessThan(7);
  });

  it('with nothing queued, the engine picks as before', async () => {
    const { boss } = await bossOnAriasTurn();
    await withDice(0.999, () => ariasTurnEnds());
    expect([...boss.legendary.used]).toEqual(['strike']);
  });

  it('refuses with no points left, an option spent this round, an unknown option or target, and a creature with none', async () => {
    const { gm, boss, send } = await bossOnAriasTurn();
    await send({ id: 'z1', option: 'fly' });
    await send({ id: 'z1', option: 'strike', targetId: 'nobody' });
    boss.legendary.used.add('strike');
    await send({ id: 'z1', option: 'strike', targetId: idOf('Aria') });
    boss.legendary.left = 0;
    await send({ id: 'z1', option: 'move' });
    boss.legendaryActions = 0; boss.legendary.left = 2; boss.legendary.used.clear();
    await send({ id: 'z1', option: 'move' });
    expect(gm.refused).toHaveLength(5);
    expect(boss.legendary.queued).toBeUndefined();
  });
});
