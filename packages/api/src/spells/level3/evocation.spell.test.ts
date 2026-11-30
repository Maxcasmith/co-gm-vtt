import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { emitters } from 'shared';
import { advanceClock } from '@/effects.ts';
import { walkParticipant } from '@/combat/runtime/movement.ts';
import { canSee } from '@/combat/runtime/proximity.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { SLUG, attackAt, bow, creatureAttack, swingAt, aria, blocked, chats, sleep, bootFixture, castAt, check, concentrationOf, dungeon, fight, hpOf, idOf, prop, resetSlots, setLevel, shutdownFixture, slotsUsed, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 3 evocation', () => {
  beforeAll(async () => {
    await bootFixture('level3-evocation');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  const daylight = () => dungeon.entities.find(e => e.name === 'Daylight');

  check('Daylight: sunlight fills a 60 ft radius from the point (Bright, Dim 60 ft beyond) for an hour', async () => {
    await resetSlots(); dungeon.entities = [];
    await castAt('Daylight', [], 3, { originGx: 8.5, originGy: 5.5 });
    assert.ok(daylight());
    assert.ok(emitters(dungeon).some(e => e.gx === 8 && e.gy === 5 && e.rangeFt === 120), 'a light 60 ft bright + 60 ft dim');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await advanceClock(SLUG, 3600 + 1);
    assert.ok(!daylight(), 'gone after an hour');
  });

  check('Daylight: overlapping Darkness from a spell of 3rd level or lower is dispelled — its caster’s concentration ends', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 13, gy: 9 } }); startRound(f);
    await castAt('Darkness', [], 2, { originGx: 10.5, originGy: 5.5 });
    assert.ok((dungeon.hazardCells ?? []).some(h => h.darkness), 'dark');
    assert.strictEqual((await concentrationOf())?.spellName, 'Darkness');
    f.aria.refillResources();
    await castAt('Daylight', [], 3, { originGx: 6.5, originGy: 5.5 });
    assert.ok(!(dungeon.hazardCells ?? []).some(h => h.darkness), 'the Darkness is gone');
    assert.strictEqual(await concentrationOf(), undefined);
    f.teardown();
  });

  check('Fireball: a 20 ft radius sphere — 8d6 Fire, Dex save for half; a 4th-level slot adds 1d6; a flammable prop in it catches', async () => {
    await resetSlots(); dungeon.entities = [prop('crate', 'Wooden Crate', 9, 6)];
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 11, gy: 5 } }); startRound(f);
    f.z.z2!.creature!.stats = { ...f.z.z2!.creature!.stats, dex: 30 };
    await withDice(0.5, () => castAt('Fireball', ['z1', 'z2'], 3, { originGx: 8.5, originGy: 5.5 })); // 8d6 at 4s = 32
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [100 - 32, 100 - 16], 'failed / saved');
    assert.ok(dungeon.entities.find(e => e.id === 'crate')?.burning, 'the crate burns');
    f.teardown();
    await setLevel(7); await resetSlots();
    const g = fight({ z1: { gx: 8, gy: 5 } }); startRound(g);
    await withDice(0.5, () => castAt('Fireball', ['z1'], 4, { originGx: 8.5, originGy: 5.5 }));
    assert.strictEqual(hpOf(g, 'z1'), 100 - 36, '9d6');
    await setLevel(5); g.teardown();
  });

  check('Lightning Bolt: a 100 ft long, 5 ft wide line from her — 8d6 Lightning to everyone in it (Dex half); one beside the line is untouched', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 12, gy: 5 }, z3: { gx: 8, gy: 8 } }); startRound(f);
    await withDice(0.5, () => castAt('Lightning Bolt', ['z1', 'z2', 'z3'], 3, { aimGx: 13.5, aimGy: 5.5 }));
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2'), hpOf(f, 'z3')], [68, 68, 100]);
    f.teardown();
  });
  const hut = () => dungeon.entities.find(e => e.name === "Leomund's Tiny Hut");

  check("Leomund's Tiny Hut: a 10 ft dome around her that those inside at the casting move through; any other creature can't walk in, can't see in, and spells of 3rd level or lower can't cross it", async () => {
    await resetSlots(); dungeon.entities = []; chats.length = 0;
    dungeon.positions = { Aria: { gx: 4, gy: 5 }, Bex: { gx: 5, gy: 5 } };
    await castAt("Leomund's Tiny Hut", [], 3);
    assert.ok(hut(), 'the dome');
    assert.deepStrictEqual([...(hut()!.ward?.allowed ?? [])].sort(), [ARIA, idOf('Bex')].sort(), 'Aria and Bex were inside');
    assert.ok(chats.some(c => /Tiny Hut/.test(c) && /DM:/.test(c)), chats.join(' | '));
    const f = fight({ z1: { gx: 10, gy: 5 } }, true); startRound(f);
    dungeon.positions!.Aria = { gx: 4, gy: 5 }; dungeon.positions!.Bex = { gx: 5, gy: 5 };
    const stop = await walkParticipant(SLUG, f.z.z1!, { gx: 10, gy: 5 }, 'approach', { gx: 4, gy: 5 }, 60, 5, []);
    assert.ok(stop.gx < 10 && Math.max(Math.abs(stop.gx - 4), Math.abs(stop.gy - 5)) * 5 > 10, `z1 comes up to it and stops (${stop.gx},${stop.gy})`);
    assert.ok(!canSee(SLUG, 'z1', ARIA), 'opaque from outside');
    assert.ok(canSee(SLUG, ARIA, 'z1'), 'transparent from inside');
    blocked.length = 0;
    await castAt('Magic Missile', ['z1', 'z1', 'z1'], 1);
    assert.match(blocked.at(-1) ?? '', /Tiny Hut/);
    assert.strictEqual(hpOf(f, 'z1'), 100, 'no spell crosses it');
    f.teardown();
  });

  check("Leomund's Tiny Hut: it ends when she leaves it", async () => {
    await resetSlots(); dungeon.entities = [];
    dungeon.positions = { Aria: { gx: 4, gy: 5 } };
    await castAt("Leomund's Tiny Hut", [], 3);
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    dungeon.positions!.Aria = { gx: 4, gy: 5 };
    assert.ok(hut(), 'up');
    aria.emit('token:move', { tokenId: 'Aria', gx: 8, gy: 5 }); await sleep(900);
    assert.ok(!hut(), 'gone');
    f.teardown();
  });
  // Wind Wall from (8,2) north-south along x = 8; Aria at (2,5) on one side, z2 at (12,5) on the other.
  const wallCells = () => (dungeon.hazardCells ?? []).filter(h => h.deflects);
  const raise = (targets: string[], dice = 0.5) => withDice(dice, () => castAt('Wind Wall', targets, 3, { originGx: 8.5, originGy: 1.5, aimGx: 8.5, aimGy: 9.5 }));

  check('Wind Wall: a wall of wind up to 50 ft long — each creature in it makes a Str save, 4d8 Bludgeoning or half; held on her concentration', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 12, gy: 5 } }); startRound(f);
    await raise(['z1']);
    assert.strictEqual(hpOf(f, 'z1'), 100 - 20, '4d8 at 5s');
    assert.ok(wallCells().some(h => h.gx === 8 && h.gy === 5) && !wallCells().some(h => h.gx === 9), 'a line along x = 8');
    assert.strictEqual((await concentrationOf())?.spellName, 'Wind Wall');
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual(wallCells().length, 0, 'gone with her concentration');
    f.teardown();
  });

  check('Wind Wall: an arrow or bolt shot through it misses automatically, either way; a swing or a spell attack isn’t stopped; fog in it blows away', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z2: { gx: 12, gy: 5 } }); startRound(f);
    // Someone else's fog over the wall's line (hers would end with her concentration anyway).
    dungeon.hazardCells = [7, 8, 9].map(gx => ({ gx, gy: 8, obscures: true, expiresOnRound: 99, fightId: f.enc.id, spell: { casterId: 'z2', name: 'Fog Cloud' } }));
    await raise([]);
    assert.ok(!(dungeon.hazardCells ?? []).some(h => h.obscures && h.gx === 8), 'no fog on the wall');
    assert.ok((dungeon.hazardCells ?? []).some(h => h.obscures && h.gx === 7), 'fog beside it stays');
    await withDice(0.9, () => creatureAttack(f, 'z2', { name: 'Arrow', bonus: 20, damage: '1d6', range: 80 }));
    await sleep(300);
    assert.strictEqual(f.aria.currentHp, 40, 'its arrow is blown aside');
    f.aria.refillResources();
    await withDice(0.9, () => swingAt('z2', bow));
    assert.strictEqual(hpOf(f, 'z2'), 100, 'hers too');
    f.aria.refillResources();
    await withDice(0.9, () => attackAt('Fire Bolt', ['z2'], 0));
    assert.ok(hpOf(f, 'z2') < 100, 'a spell attack goes through');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
});
