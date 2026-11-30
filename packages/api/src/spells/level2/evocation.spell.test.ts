import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { characterLightRangeFt } from 'shared';
import { litAt } from '@/combat/runtime/environment.ts';
import { isLineObscured, triggerHazardsAtTurnEnd } from '@/combat/runtime/hazards.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { spellOf } from '@/spells/fixture.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { aria, saveResults, sleep, attackAt, blocked, concentrationOf, swings, castAt, dungeon, hold, idOf, sword, bootFixture, check, fight, hpOf, resetSlots, setLevel, shutdownFixture, SLUG, slotsUsed, startRound, withDice } from '@/spells/fixture.ts';

describe('Level 2 evocation', () => {
  beforeAll(async () => {
    await bootFixture('level2-evocation');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  const endOf = (id: string, round: number) => getStateEngine(SLUG).trigger('afterTurn', { participantId: id, participantName: id, isPlayer: false, round });
  const startOf = (id: string, round: number) => getStateEngine(SLUG).trigger('beforeTurn', { participantId: id, participantName: id, isPlayer: false, round });

  check("Melf's Acid Arrow: a hit deals 4d4 Acid, then 2d4 more at the end of the target's next turn — and no more after that", async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0.9, () => attackAt("Melf's Acid Arrow", ['z1'], 2)); // d20 19 (a hit, not a crit), every d4 a 4
    assert.strictEqual(hpOf(f, 'z1'), 100 - 16, '4d4');
    await withDice(0.9, async () => { await startOf('z1', 1); await endOf('z1', 1); });
    assert.strictEqual(hpOf(f, 'z1'), 100 - 16 - 8, 'then 2d4 at the end of its next turn');
    await withDice(0.9, async () => { await startOf('z1', 2); await endOf('z1', 2); });
    assert.strictEqual(hpOf(f, 'z1'), 100 - 24, 'once');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    f.teardown();
  });

  check("Melf's Acid Arrow: a miss splashes half the first damage only, nothing later", async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0, () => attackAt("Melf's Acid Arrow", ['z1'], 2)); // d20 1: a miss; dice at 1
    assert.strictEqual(hpOf(f, 'z1'), 98, 'half of 4');
    await withDice(0.9, async () => { await startOf('z1', 1); await endOf('z1', 1); });
    assert.strictEqual(hpOf(f, 'z1'), 98, 'no later acid on a miss');
    f.teardown();
  });

  check("Melf's Acid Arrow: a 3rd-level slot is 5d4 now and 3d4 later", async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0.9, () => attackAt("Melf's Acid Arrow", ['z1'], 3));
    assert.strictEqual(hpOf(f, 'z1'), 80);
    await withDice(0.9, async () => { await startOf('z1', 1); await endOf('z1', 1); });
    assert.strictEqual(hpOf(f, 'z1'), 68);
    f.teardown();
  });

  check('Continual Flame: the object in her hand burns with a flame that sheds light 20 ft bright and 20 more dim, and never goes out', async () => {
    await resetSlots();
    await hold(sword);
    await castAt('Continual Flame', [idOf('Aria')], 2);
    const aria = (await getCharacter(SLUG, idOf('Aria')))!;
    const blade = aria.inventory!.find(i => i.id === sword.id)!;
    assert.strictEqual(blade.lightEmissionRangeFt, 40, 'the sword itself now sheds light');
    assert.strictEqual(characterLightRangeFt(aria), 40, 'held, it lights her');
    assert.strictEqual(dungeon.lightSources?.Aria, 40, 'the map has it');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, inventory: c.inventory!.map(i => i.id === sword.id ? { ...i, lightEmissionRangeFt: undefined } as never : i) }));
  });

  check('Continual Flame: nothing in her hands is refused, nothing spent', async () => {
    await resetSlots(); blocked.length = 0;
    await updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, equipment: {} }));
    await castAt('Continual Flame', [idOf('Aria')], 2);
    assert.strictEqual(blocked.length, 1);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    await hold(sword);
  });

  const darkCells = () => (dungeon.hazardCells ?? []).filter(h => h.spell?.name === 'Darkness');

  check('Darkness: a 15 ft sphere of magical darkness — Heavily Obscured, and no torch or lantern lights it — while she concentrates', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    dungeon.pointLights = [{ gx: 8, gy: 3, rangeFt: 30 }];
    assert.ok(litAt(dungeon, dungeon.positions!, 8, 5), 'a lantern lights the spot before');
    await castAt('Darkness', [], 2, { originGx: 8, originGy: 5 });
    assert.ok(darkCells().length > 0 && darkCells().every(h => h.obscures && h.darkness));
    assert.ok(!litAt(dungeon, dungeon.positions!, 8, 5), 'nonmagical light can’t light it');
    assert.ok(litAt(dungeon, dungeon.positions!, 8, 1), 'outside the sphere the lantern still lights');
    assert.ok(isLineObscured(SLUG, 'Aria', 2, 5, 8, 5), 'looking into it: Heavily Obscured');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await breakConcentration(SLUG, idOf('Aria'));
    assert.strictEqual(darkCells().length, 0);
    assert.ok(litAt(dungeon, dungeon.positions!, 8, 5), 'gone with her concentration');
    dungeon.pointLights = []; f.teardown();
  });

  check('Darkness: a light spell of 2nd level or lower whose light is in the area is dispelled', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 1, gy: 1 } }); startRound(f);
    const engine = getStateEngine(SLUG);
    for (const id of ['z1', 'z2']) await registerSpellHooks(engine, spellOf('Light').combat!.hooks!, 'Light', { ownerId: id, casterId: id, casterLevel: 1, slotLevel: 0, currentRound: 1, currentWorldTimeSecs: 0 } as never);
    await castAt('Darkness', [], 2, { originGx: 8, originGy: 5 });
    assert.ok(!engine.hasHookOwnedBy('z1', 'illuminationSource'), 'the Light on z1, inside: dispelled');
    assert.ok(engine.hasHookOwnedBy('z2', 'illuminationSource'), 'the Light on z2, far off: kept');
    await breakConcentration(SLUG, idOf('Aria')); f.teardown();
  });

  const blade = async () => (await getCharacter(SLUG, idOf('Aria')))!.inventory!.find(i => i.name === 'Flame Blade') as (import('shared').Weapon & { lightEmissionRangeFt?: number }) | undefined;

  check('Flame Blade: a Bonus Action puts a fiery blade in her hand — 3d6 Fire + her casting modifier, a light of its own — held by concentration', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Flame Blade', [idOf('Aria')], 2);
    const b = await blade();
    assert.ok(b, 'conjured');
    assert.deepStrictEqual([b.damage, b.damageType, b.lightEmissionRangeFt], ['3d6', 'Fire', 20]);
    assert.strictEqual((await getCharacter(SLUG, idOf('Aria')))!.equipment?.mainHand, b.id, 'in her hand');
    assert.strictEqual((await concentrationOf())?.spellName, 'Flame Blade');
    assert.ok(!f.aria.hasResource('bonusAction') && f.aria.hasResource('action'), 'a Bonus Action to evoke');
    swings.length = 0;
    await withDice(0.9, async () => { (await import('@/spells/fixture.ts')).aria.emit('combat:attack', { attackerId: idOf('Aria'), attackerName: 'Aria', targetId: 'z1', weapon: b, actionType: 'action' }); await new Promise(r => setTimeout(r, 1500)); });
    assert.strictEqual(hpOf(f, 'z1'), 100 - (18 + 3), 'a melee spell attack: 3d6 (all 6s) + 3 Intelligence');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.strictEqual(await blade(), undefined, 'the spell over, the blade is gone');
    f.teardown();
  });

  check('Flame Blade: a 3rd-level slot makes it 4d6', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Flame Blade', [idOf('Aria')], 3);
    assert.strictEqual((await blade())?.damage, '4d6');
    await breakConcentration(SLUG, idOf('Aria')); f.teardown();
    await hold(sword);
  });

  const gustCells = () => (dungeon.hazardCells ?? []).filter(h => h.spell?.name === 'Gust of Wind');
  const gust = (ids: string[], dice: number) => withDice(dice, () => castAt('Gust of Wind', ids, 2, { originGx: 2.5, originGy: 5.5, aimGx: 9, aimGy: 5 }));
  const at = (id: string) => dungeon.positions![id];

  check('Gust of Wind: a 60 ft line from her; a creature in it that fails its Str save is pushed 15 ft away along it; it is Difficult Terrain; she concentrates', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 5, gy: 8 } }); startRound(f);
    await gust(['z1'], 0);
    assert.deepStrictEqual(at('z1'), { gx: 8, gy: 5 }, 'pushed 15 ft east');
    assert.deepStrictEqual(at('z2'), { gx: 5, gy: 8 }, 'out of the line');
    assert.ok(gustCells().some(h => h.gx === 12 && h.gy === 5) && !gustCells().some(h => h.gy === 8), 'the line runs east, 10 ft wide');
    assert.ok(gustCells().every(h => h.multiplier === 2), 'Difficult Terrain');
    assert.strictEqual((await concentrationOf())?.spellName, 'Gust of Wind');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.strictEqual(gustCells().length, 0);
    f.teardown();
  });

  check('Gust of Wind: ending a turn in the line is another save — fail, pushed again; a success stays put', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 5, gy: 5 } }); startRound(f);
    await gust(['z1'], 0.999);
    assert.deepStrictEqual(at('z1'), { gx: 5, gy: 5 }, 'saved at the cast');
    await withDice(0.999, () => triggerHazardsAtTurnEnd(SLUG, f.z.z1!));
    assert.deepStrictEqual(at('z1'), { gx: 5, gy: 5 }, 'saved again');
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z1!));
    assert.deepStrictEqual(at('z1'), { gx: 8, gy: 5 }, 'failed at the end of its turn: pushed');
    await breakConcentration(SLUG, idOf('Aria')); f.teardown();
  });

  const beam = () => dungeon.entities.find(e => e.rolling && e.name === 'Moonbeam');
  const moveBeam = async (gx: number, gy: number) => { aria.emit('combat:hazard:move', { hazardId: beam()!.id, gx, gy }); await sleep(1200); };

  check('Moonbeam: a beam on a point — every creature in it saves (Con) at once: 2d10 Radiant, half on a success; it can be cast right onto them', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 7, gy: 5 }, z3: { gx: 11, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Moonbeam', [], 2, { originGx: 6, originGy: 5 }));
    assert.ok(beam(), 'placed on a creature’s space');
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2'), hpOf(f, 'z3')], [98, 98, 100], 'both in it failed: 2d10 at 1s');
    assert.strictEqual((await concentrationOf())?.spellName, 'Moonbeam');
    await breakConcentration(SLUG, idOf('Aria')); f.teardown();
  });

  check('Moonbeam: ending a turn in it is a save too; a 3rd-level slot is 3d10', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0.999, () => castAt('Moonbeam', [], 3, { originGx: 6, originGy: 5 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 15, 'saved: half of 30');
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z1!));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 15, 'once per turn (2024): it saved on this turn already');
    f.z.z1!.refillResources(); // its own turn
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z1!));
    assert.strictEqual(hpOf(f, 'z1'), 85 - 3, 'end of its turn: failed, 3d10 at 1s');
    await breakConcentration(SLUG, idOf('Aria')); f.teardown();
  });

  check('Moonbeam: an Action on a later turn moves it up to 60 ft — whoever it lands on saves; it does not stop at creatures in between', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 1 }, z2: { gx: 8, gy: 1 }, z3: { gx: 12, gy: 1 } }); startRound(f);
    await withDice(0, () => castAt('Moonbeam', [], 2, { originGx: 3, originGy: 8 }));
    startRound(f, 2);
    await withDice(0, () => moveBeam(12, 1));
    assert.deepStrictEqual([beam()!.x, beam()!.y], [12, 1], 'it went the whole way');
    assert.strictEqual(hpOf(f, 'z3'), 98, 'z3 saved and failed');
    assert.strictEqual(hpOf(f, 'z2'), 100, 'passed over, not landed on');
    assert.ok(!f.aria.hasResource('action') && f.aria.hasResource('bonusAction'), 'a Magic action, not a Bonus Action');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.strictEqual(beam(), undefined);
    f.teardown();
  });

  check('Scorching Ray: three rays, one attack each, 2d6 Fire a hit — all at one target or split', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 9, gy: 2 } }); startRound(f);
    await withDice(0.9, () => attackAt('Scorching Ray', ['z1', 'z1', 'z2'], 2)); // d20 19s, d6 6s
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [100 - 24, 100 - 12], 'two rays on z1, one on z2');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    f.teardown();
  });

  check('Scorching Ray: a 3rd-level slot adds a fourth ray; more rays than the slot gives are not thrown', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0.9, () => attackAt('Scorching Ray', ['z1', 'z1', 'z1', 'z1', 'z1'], 3));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 48, 'four rays, not five');
    await resetSlots(); f.aria.refillResources();
    await withDice(0, () => attackAt('Scorching Ray', ['z1', 'z1', 'z1'], 2));
    assert.strictEqual(hpOf(f, 'z1'), 52, 'misses do nothing');
    f.teardown();
  });

  check('Shatter: each creature in the 10 ft sphere saves (Con) — 3d8 Thunder, half on a success; a Construct saves with Disadvantage', async () => {
    await resetSlots(); saveResults.length = 0;
    const f = fight({ z1: { gx: 8, gy: 5 }, golem: { gx: 9, gy: 5 } }, false, {}, { types: { golem: 'Construct' } }); startRound(f);
    await withDice(0, () => castAt('Shatter', ['z1', 'golem'], 2, { originGx: 8.5, originGy: 5.5 }));
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'golem')], [97, 97], 'failed: 3d8 at 1s');
    const modes = saveResults.flatMap(r => r.outcomes).map(o => [o.targetId, o.breakdown.mode]);
    assert.deepStrictEqual(modes, [['z1', 'normal'], ['golem', 'disadvantage']]);
    await resetSlots(); f.aria.refillResources();
    await withDice(0.999, () => castAt('Shatter', ['z1'], 3, { originGx: 8.5, originGy: 5.5 }));
    assert.strictEqual(hpOf(f, 'z1'), 97 - 16, 'saved: half of 4d8 at max (32)');
    f.teardown();
  });

  check('Shatter: an unattended object in the sphere takes the damage too; one outside does not', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    dungeon.entities = dungeon.entities.filter(e => !['urn', 'far-urn'].includes(e.id));
    dungeon.entities.push({ id: 'urn', type: 'object', name: 'Clay Urn', x: 8, y: 5, width: 1, height: 1, discovered: true } as never);
    dungeon.entities.push({ id: 'far-urn', type: 'object', name: 'Clay Urn', x: 2, y: 9, width: 1, height: 1, discovered: true } as never);
    await withDice(0.999, () => castAt('Shatter', [], 2, { originGx: 8.5, originGy: 5.5 }));
    const urn = dungeon.entities.find(e => e.id === 'urn');
    assert.ok(!urn || urn.hp !== undefined, 'the urn in the blast took damage (or broke)');
    assert.strictEqual(dungeon.entities.find(e => e.id === 'far-urn')?.hp, undefined, 'the far one is untouched');
    dungeon.entities = dungeon.entities.filter(e => !['urn', 'far-urn'].includes(e.id));
    f.teardown();
  });

  const force = () => dungeon.entities.find(e => e.rolling && e.name === 'Spiritual Weapon');
  const moveForce = async (gx: number, gy: number) => { aria.emit('combat:hazard:move', { hazardId: force()!.id, gx, gy }); await sleep(1200); };

  check('Spiritual Weapon: a Bonus Action puts a spectral weapon where she aims, and it strikes a foe within 5 ft at once — 1d8 Force + her modifier on a hit', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 12, gy: 2 } }); startRound(f);
    await withDice(0.9, () => castAt('Spiritual Weapon', [], 2, { originGx: 7, originGy: 5 })); // d20 19, d8 8
    assert.ok(force(), 'placed');
    assert.strictEqual(hpOf(f, 'z1'), 100 - 11, '8 + 3');
    assert.strictEqual(hpOf(f, 'z2'), 100, 'out of its reach');
    assert.ok(!f.aria.hasResource('bonusAction') && f.aria.hasResource('action'));
    assert.strictEqual((await concentrationOf())?.spellName, 'Spiritual Weapon');
    await breakConcentration(SLUG, idOf('Aria'));
    assert.strictEqual(force(), undefined, 'gone with her concentration');
    f.teardown();
  });

  check('Spiritual Weapon: a later Bonus Action moves it up to 20 ft and it strikes again; farther is refused; a miss does nothing', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 12, gy: 6 } }); startRound(f);
    await withDice(0, () => castAt('Spiritual Weapon', [], 2, { originGx: 7, originGy: 5 }));
    assert.strictEqual(hpOf(f, 'z1'), 100, 'a natural 1: missed');
    startRound(f, 2); blocked.length = 0;
    await moveForce(12, 5); // 25 ft
    assert.strictEqual(blocked.length, 1, 'beyond 20 ft');
    assert.deepStrictEqual([force()!.x, force()!.y], [7, 5]);
    await withDice(0.9, () => moveForce(11, 5));
    assert.deepStrictEqual([force()!.x, force()!.y], [11, 5]);
    assert.strictEqual(hpOf(f, 'z2'), 89, 'struck z2 beside its new spot');
    assert.ok(!f.aria.hasResource('bonusAction'));
    await breakConcentration(SLUG, idOf('Aria')); f.teardown();
  });

  check('Spiritual Weapon: a 3rd-level slot strikes for 2d8 + her modifier', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0.9, () => castAt('Spiritual Weapon', [], 3, { originGx: 7, originGy: 5 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 19);
    await breakConcentration(SLUG, idOf('Aria')); f.teardown();
  });
});
