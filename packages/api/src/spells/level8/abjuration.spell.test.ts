import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { SLUG, attackAt, blocked, bootFixture, castAt, check, concentrationOf, dungeon, fight, hasCondition, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');

describe('Level 8 abjuration', () => {
  beforeAll(async () => {
    await bootFixture('level8-abjuration');
    await setLevel(15);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Antimagic Field: a 10-ft field round her, moving with her — no spell can be cast into it or out of it; it ends with her concentration', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 9, gy: 5 } }); startRound(f);
    await castAt('Antimagic Field', [ARIA], 8);
    assert.strictEqual((await concentrationOf())?.spellName, 'Antimagic Field');
    f.aria.refillResources(); blocked.length = 0;
    await withDice(0.9, () => attackAt('Fire Bolt', ['z2'], 0));
    assert.strictEqual(hpOf(f, 'z2'), 100, 'she can\u2019t cast from inside it');
    assert.match(blocked.at(-1) ?? '', /Antimagic Field/);
    dungeon.positions!.Aria = { gx: 4, gy: 5 };
    await checkMovementTriggers(SLUG, ARIA, 2, 5, 4, 5);
    assert.strictEqual(dungeon.entities.find(e => e.name === 'Antimagic Field')?.x, 4, 'it goes with her');
    await breakConcentration(SLUG, ARIA);
    f.aria.refillResources();
    await withDice(0.9, () => attackAt('Fire Bolt', ['z2'], 0));
    assert.ok(hpOf(f, 'z2') < 100, 'gone: magic works');
    f.teardown();
  });

  check('Holy Aura: those of her side in 30 ft have Advantage on every save and attackers have Disadvantage against them, while she concentrates', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    await castAt('Holy Aura', [ARIA, BEX], 8);
    const mode = async (id: string, ab: 'str' | 'wis') => (await withDice(0.5, () => rollSavingThrow(SLUG, id, ab, 10))).breakdown?.mode;
    assert.deepStrictEqual([await mode(BEX, 'str'), await mode(BEX, 'wis')], ['advantage', 'advantage']);
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(BEX, 'attackerDisadvantage'), 'attackers at Disadvantage');
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual(await mode(BEX, 'str'), 'normal');
    f.teardown();
  });

  check('Mind Blank: the willing creature touched is immune to Psychic damage and Charmed, and hidden from Divination, for 24 hours', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    await castAt('Mind Blank', [BEX], 8);
    const hp = f.bex!.currentHp;
    await dealDamage(SLUG, 'z1', 'Mind Spike', f.bex!, 10, 'Psychic');
    assert.strictEqual(f.bex!.currentHp, hp, 'no Psychic damage');
    await applyCondition(SLUG, BEX, 'Charmed', 'z1');
    assert.ok(!(await hasCondition(BEX, 'Charmed')));
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(BEX, 'nondetection'));
    f.teardown();
  });
});
