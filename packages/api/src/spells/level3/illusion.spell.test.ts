import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { loadPartyAllies, savePartyAllies } from '@/storage.ts';
import { advanceClock } from '@/effects.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { resolveShake } from '@/socketHandlers/combatHelpers.ts';
import { SLUG, blocked, aria, sleep, speedOf, beginTurn, bootFixture, castAt, check, clearWall, concentrationOf, conditionsOf, dungeon, endTurn, fight, idOf, resetSlots, setLevel, shutdownFixture, slotsUsed, startRound, withDice, withWall } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 3 illusion', () => {
  beforeAll(async () => {
    await bootFixture('level3-illusion');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Fear: each creature in a 30 ft cone makes a Wis save or is Frightened for the duration; one behind her is untouched', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 5, gy: 6 }, z3: { gx: 0, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Fear', ['z1', 'z2', 'z3'], 3, { aimGx: 8.5, aimGy: 5.5 }));
    assert.deepStrictEqual(['z1', 'z2', 'z3'].map(id => conditionsOf(f, id).includes('Frightened')), [true, true, false]);
    assert.strictEqual((await concentrationOf())?.spellName, 'Fear');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await breakConcentration(SLUG, ARIA);
    assert.ok(!conditionsOf(f, 'z1').includes('Frightened'), 'gone with her concentration');
    f.teardown();
  });

  check('Fear: on its turn a Frightened creature runs from her; ending its turn where it can see her, it stays afraid — out of her sight it saves, and a success ends it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Fear', ['z1'], 3, { aimGx: 8.5, aimGy: 5.5 }));
    await beginTurn('z1', 2);
    const at = dungeon.positions!.z1!;
    assert.ok(at.gx > 4, `it ran from her (${at.gx},${at.gy})`);
    await withDice(0.999, () => endTurn('z1', 2));
    assert.ok(conditionsOf(f, 'z1').includes('Frightened'), 'she is in sight: no save');
    const wall: [number, number][] = [[3, 3], [3, 4], [3, 5], [3, 6], [3, 7]];
    withWall(wall);
    await withDice(0.999, () => endTurn('z1', 3));
    clearWall(wall);
    assert.ok(!conditionsOf(f, 'z1').includes('Frightened'), 'out of sight, it saved');
    assert.ok(!getStateEngine(SLUG).hasHookFromSource('z1', 'Fear'), 'the spell ends on it');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
  check('Hypnotic Pattern: each creature in the 30 ft cube makes a Wis save or is Charmed — Incapacitated with Speed 0 — while she concentrates; damage frees one, a shake (an ally’s action) frees another', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 9, gy: 6 }, z3: { gx: 13, gy: 9 } }, true); startRound(f);
    await withDice(0, () => castAt('Hypnotic Pattern', ['z1', 'z2'], 3, { originGx: 8.5, originGy: 5.5 }));
    for (const id of ['z1', 'z2']) assert.deepStrictEqual(conditionsOf(f, id).sort(), ['Charmed', 'Incapacitated'], id);
    assert.strictEqual(await speedOf('z1'), 0, 'Speed 0');
    assert.deepStrictEqual(conditionsOf(f, 'z3'), [], 'outside it');
    assert.strictEqual((await concentrationOf())?.spellName, 'Hypnotic Pattern');
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: ARIA });
    await sleep(300);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'damage snaps it out');
    assert.ok(await speedOf('z1') > 0);
    dungeon.positions!.Bex = { gx: 10, gy: 6 }; f.bex!.refillResources();
    assert.strictEqual(await resolveShake(SLUG, idOf('Bex'), 'z2'), true);
    assert.deepStrictEqual(conditionsOf(f, 'z2'), [], 'shaken out of its stupor');
    f.teardown();
  });
  check('Major Image: a 20 ft cube image (sound, smell and heat in the fiction) where she aims, held by concentration, moved with a Magic action anywhere within 120 ft', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 13, gy: 0 } }); startRound(f);
    await castAt('Major Image', [], 3, { originGx: 6, originGy: 5 });
    const img = dungeon.entities.find(e => e.illusion);
    assert.ok(img);
    assert.deepStrictEqual([img!.width, img!.height], [4, 4], 'a 20 ft cube');
    assert.strictEqual((await concentrationOf())?.spellName, 'Major Image');
    f.aria.refillResources();
    dungeon.positions!.Aria = { gx: 0, gy: 0 };
    aria.emit('combat:illusion:move', { illusionId: img!.id, gx: 13, gy: 9 }); await sleep(500); // 65 ft from her: past Silent Image's 60
    assert.ok(img!.x >= 11, `moved (${img!.x},${img!.y})`);
    assert.strictEqual(f.aria.actionsRemaining, 0, 'a Magic action');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!dungeon.entities.some(e => e.illusion), 'gone with her concentration');
    f.teardown();
  });
  const steeds = async () => (await loadPartyAllies(SLUG)).filter(a => a.summonedBy === 'Phantom Steed');

  check('Phantom Steed: a Large quasi-real horse (a Riding Horse with Speed 100) joins her for an hour — out of a fight only (a minute to cast)', async () => {
    await savePartyAllies(SLUG, []); await resetSlots();
    await castAt('Phantom Steed', [], 3);
    const [steed] = await steeds();
    assert.ok(steed, 'summoned');
    assert.deepStrictEqual([steed!.size, steed!.speed, steed!.ac, steed!.ownerId], ['Large', 100, 11, ARIA]);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await advanceClock(SLUG, 3600 + 1);
    assert.strictEqual((await steeds()).length, 0, 'it fades after an hour');
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f); blocked.length = 0;
    await castAt('Phantom Steed', [], 3);
    assert.ok(blocked.length > 0 && (await steeds()).length === 0, 'not in a fight');
    f.teardown();
  });

  check('Phantom Steed: any damage ends it', async () => {
    await savePartyAllies(SLUG, []); await resetSlots();
    await castAt('Phantom Steed', [], 3);
    const [steed] = await steeds();
    const f = fight({ [steed!.id]: { gx: 3, gy: 5 } }, false, {}, { allies: [steed!.id] }); startRound(f);
    await applyDamageToCreature(SLUG, steed!.id, 1, { sourceId: 'z1' });
    await sleep(300);
    assert.strictEqual((await steeds()).length, 0, 'gone');
    f.teardown();
  });
});
