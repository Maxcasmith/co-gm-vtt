import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { trySpendSpellCast } from '@/combat/runtime/resources.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { SLUG, blocked, bootFixture, castAt, chats, check, clearWall, concentrationOf, dungeon, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice, withWall } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');

describe('Level 4 transmutation', () => {
  beforeAll(async () => {
    await bootFixture('level4-transmutation');
    await setLevel(7);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Stoneskin: the willing creature touched resists Bludgeoning, Piercing and Slashing while she concentrates; a foe is refused', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Stoneskin', [ARIA], 4);
    assert.strictEqual((await concentrationOf())?.spellName, 'Stoneskin');
    await withDice(0.999, () => dealDamage(SLUG, 'z1', 'Slam', f.aria, 10, 'Slashing')); // her Concentration save holds
    assert.strictEqual(f.aria.currentHp, 35, 'Slashing halved');
    await withDice(0.999, () => dealDamage(SLUG, 'z1', 'Slam', f.aria, 10, 'Piercing'));
    assert.strictEqual(f.aria.currentHp, 30, 'Piercing halved');
    await withDice(0.999, () => dealDamage(SLUG, 'z1', 'Breath', f.aria, 10, 'Fire'));
    assert.strictEqual(f.aria.currentHp, 20, 'Fire in full');
    await breakConcentration(SLUG, ARIA);
    await dealDamage(SLUG, 'z1', 'Slam', f.aria, 10, 'Bludgeoning');
    assert.strictEqual(f.aria.currentHp, 10, 'over with her concentration');
    f.aria.currentHp = 40;
    f.aria.refillResources(); await resetSlots(); blocked.length = 0;
    await castAt('Stoneskin', ['z1'], 4);
    assert.ok(!getStateEngine(SLUG).hasHookFromSource('z1', 'Stoneskin'), 'not on a foe: ' + blocked.join(' | '));
    f.teardown();
  });

  check('Polymorph: a foe failing its Wis save becomes a Beast — its AC, Speed and attack, Temporary HP of the beast\'s HP; losing them ends it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    const z = f.z.z1!.creature!;
    await withDice(0, () => castAt('Polymorph', ['z1'], 4)); // it rolls a 1
    assert.strictEqual((await concentrationOf())?.spellName, 'Polymorph');
    assert.deepStrictEqual([z.ac, z.speed, z.attacks.map(a => a.name), z.tempHp], [12, 40, ['Cat Scratch'], 2], 'a Cat');
    assert.strictEqual(z.actions.length, 0, 'none of its own actions or spells');
    await dealDamage(SLUG, ARIA, 'Fire Bolt', f.z.z1!, 5, 'Fire');
    assert.strictEqual(hpOf(f, 'z1'), 97, 'the 2 temp HP soak, the rest carries through');
    assert.deepStrictEqual([z.ac, z.speed, z.attacks.map(a => a.name)], [8, 30, ['Slam']], 'its own shape back');
    assert.ok(!(await concentrationOf()), 'the spell is over');
    f.teardown();
  });

  check('Polymorph: a made save leaves the foe as it is; breaking concentration turns a failed one back', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    const z = f.z.z1!.creature!;
    await withDice(0.999, () => castAt('Polymorph', ['z1'], 4));
    assert.deepStrictEqual([z.ac, z.attacks[0]!.name, z.tempHp], [8, 'Slam', 0], 'saved: unchanged');
    f.aria.refillResources(); await resetSlots();
    await withDice(0, () => castAt('Polymorph', ['z1'], 4));
    assert.strictEqual(z.ac, 12);
    await breakConcentration(SLUG, ARIA);
    assert.deepStrictEqual([z.ac, z.attacks[0]!.name, z.tempHp], [8, 'Slam', 0], 'its own shape back, the temp HP gone');
    f.teardown();
  });

  check('Polymorph: an ally takes it willingly — the strongest Beast its level allows, its HP as temp HP, no spells; it ends with her concentration', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    await withDice(0.999, () => castAt('Polymorph', [BEX], 4)); // an ally doesn't save, whatever it would roll
    const bex = await getCharacter(SLUG, BEX);
    assert.strictEqual(bex?.wildShape?.form, 'Giant Hyena');
    assert.strictEqual(f.bex!.tempHp, 45);
    assert.match(await trySpendSpellCast(SLUG, BEX, bex!, 1, 'Magic Missile') ?? '', /can't cast spells/);
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual((await getCharacter(SLUG, BEX))?.wildShape, undefined, 'its own shape back');
    assert.strictEqual(f.bex!.tempHp, 0, 'what temp HP remained vanishes');
    f.teardown();
  });

  check('Stone Shape: in a fight, a wall cell she touches opens into a passage; one out of reach stays; out of a fight the DM shapes it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    withWall([[3, 5], [8, 2]]);
    await castAt('Stone Shape', [], 4, { originGx: 3, originGy: 5, question: 'a passage' });
    assert.strictEqual(dungeon.cells![5]![3], 1, 'the wall beside her is open');
    f.aria.refillResources(); await resetSlots();
    await castAt('Stone Shape', [], 4, { originGx: 8, originGy: 2, question: 'a passage' });
    assert.strictEqual(dungeon.cells![2]![8], 0, 'too far to touch');
    clearWall([[3, 5], [8, 2]]);
    f.teardown();
    await resetSlots(); chats.length = 0;
    await castAt('Stone Shape', [], 4, { question: 'a stone coffer from the boulder' });
    assert.ok(chats.some(c => /a stone coffer from the boulder/.test(c) && /DM:/.test(c)), chats.join(' | '));
  });

  check('Fabricate: ten minutes of work, so not in a fight; out of one the DM is told what she makes', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    blocked.length = 0;
    await castAt('Fabricate', [], 4, { question: 'a rope bridge from the pines' });
    assert.strictEqual((await getCharacter(SLUG, ARIA))?.spellSlotsUsed?.[3] ?? 0, 0, 'refused: no slot');
    assert.ok(blocked.length > 0, 'told why');
    f.teardown();
    await resetSlots(); chats.length = 0;
    await castAt('Fabricate', [], 4, { question: 'a rope bridge from the pines' });
    assert.ok(chats.some(c => /a rope bridge from the pines/.test(c) && /DM:/.test(c)), chats.join(' | '));
  });

  check('Control Water: she names the effect and the DM plays it, the whirlpool\'s Strength save at her DC; held by concentration', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Control Water', [], 4, { question: 'a whirlpool in the mill pond' });
    assert.ok(chats.some(c => /a whirlpool in the mill pond/.test(c) && /DM:/.test(c) && /DC \d+/.test(c)), chats.join(' | '));
    assert.strictEqual((await concentrationOf())?.spellName, 'Control Water');
    await breakConcentration(SLUG, ARIA);
  });
});
