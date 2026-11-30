import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter } from '@/storage.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { SLUG, bootFixture, castAt, chats, check, concentrationOf, conditionsOf, dungeon, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');

describe('Level 8 transmutation', () => {
  beforeAll(async () => {
    await bootFixture('level8-transmutation');
    await setLevel(15);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Animal Shapes: a willing creature becomes a Beast — the Wild Shape sheet, the Beast’s HP as temp HP', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await castAt('Animal Shapes', [BEX], 8);
    assert.ok((await getCharacter(SLUG, BEX))?.wildShape, 'shaped');
    assert.ok(f.bex!.tempHp > 0, 'temp HP');
    f.teardown();
  });

  check('Control Weather: ten minutes’ casting — the DM is told the change, while she concentrates', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Control Weather', [], 8, { question: 'clear the storm, calm the wind' });
    assert.ok(chats.some(c => /clear the storm/.test(c) && /DM:/.test(c)), chats.join(' | '));
    assert.strictEqual((await concentrationOf())?.spellName, 'Control Weather');
    await breakConcentration(SLUG, ARIA);
  });

  check('Earthquake: the ground shakes — creatures in it save (Dex) or fall Prone; it is Difficult Terrain while she concentrates', async () => {
    await resetSlots(); dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Earthquake', ['z1'], 8, { originGx: 8, originGy: 5 }));
    assert.ok(conditionsOf(f, 'z1').includes('Prone'));
    assert.ok((dungeon.hazardCells ?? []).some(h => h.spell?.name === 'Earthquake' && h.multiplier === 2));
    assert.strictEqual(hpOf(f, 'z1'), 100);
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
});
