import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter, loadPartyAllies, savePartyAllies } from '@/storage.ts';
import { advanceClock } from '@/effects.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { SLUG, bootFixture, castAt, chats, check, clearWall, concentrationOf, conditionsOf, dungeon, endTurn, fight, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice, withWall } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 5 transmutation', () => {
  beforeAll(async () => {
    await bootFixture('level5-transmutation');
    await setLevel(9);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  const objects = async () => (await loadPartyAllies(SLUG)).filter(a => a.summonedBy === 'Animate Objects');

  check('Animate Objects: as many objects as her casting modifier come alive beside her — Constructs, AC 15, 10 HP, a Slam at her spell attack for 1d4 + 3; they go when her concentration ends', async () => {
    await savePartyAllies(SLUG, []); await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Animate Objects', [ARIA], 5);
    const sheet = (await getCharacter(SLUG, ARIA))!;
    const mod = Math.floor((sheet.stats.int - 10) / 2);
    const all = await objects();
    assert.strictEqual(all.length, mod, 'one per point of her modifier');
    const o = all[0]!;
    assert.deepStrictEqual([o.creatureType, o.ac, o.hp], ['Construct', 15, 10]);
    assert.deepStrictEqual(o.attacks.map(a => [a.name, a.bonus, a.damage]), [['Slam', mod + (sheet.proficiencyBonus ?? 2), '1d4+3']]);
    assert.strictEqual((await concentrationOf())?.spellName, 'Animate Objects');
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual((await objects()).length, 0);
    f.teardown();
  });

  check('Animate Objects: one more d4 on the Slam per slot level above 5th', async () => {
    await savePartyAllies(SLUG, []); await resetSlots(); await setLevel(11);
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Animate Objects', [ARIA], 6);
    assert.strictEqual((await objects())[0]?.attacks[0]?.damage, '2d4+3');
    await breakConcentration(SLUG, ARIA); await setLevel(9);
    f.teardown();
  });

  check('Awaken: eight hours’ work — the DM is told the Beast or plant she wakes, its Int 10 and its 30 days Charmed', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Awaken', [], 5, { question: 'the old oak by the mill' });
    assert.ok(chats.some(c => /the old oak by the mill/.test(c) && /DM:/.test(c) && /30 days/.test(c)), chats.join(' | '));
  });

  check('Passwall: a passage opens through the wall she points at, up to 20 ft deep, and closes after an hour', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    withWall([[4, 5], [5, 5], [6, 5]]);
    await castAt('Passwall', [], 5, { originGx: 4, originGy: 5 });
    assert.deepStrictEqual([4, 5, 6].map(x => dungeon.cells![5]![x]), [1, 1, 1], 'through all three');
    f.teardown();
    await advanceClock(SLUG, 3601);
    assert.deepStrictEqual([4, 5, 6].map(x => dungeon.cells![5]![x]), [0, 0, 0], 'closed after an hour');
    clearWall([[4, 5], [5, 5], [6, 5]]);
  });

  check('Telekinesis: a creature failing its Str save is moved up to 30 ft to where she points and Restrained until the end of her next turn', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Telekinesis', ['z1'], 5, { originGx: 11, originGy: 7 }));
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 11, gy: 7 }, 'moved');
    assert.ok(conditionsOf(f, 'z1').includes('Restrained'));
    assert.strictEqual((await concentrationOf())?.spellName, 'Telekinesis');
    await endTurn(ARIA, 1, true);
    assert.ok(conditionsOf(f, 'z1').includes('Restrained'), 'still held as this turn ends');
    await endTurn(ARIA, 2, true);
    assert.ok(!conditionsOf(f, 'z1').includes('Restrained'), 'free after her next turn');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Telekinesis: a made save leaves it where it is', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0.999, () => castAt('Telekinesis', ['z1'], 5, { originGx: 11, originGy: 7 }));
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 8, gy: 5 });
    assert.ok(!conditionsOf(f, 'z1').includes('Restrained'));
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
});
