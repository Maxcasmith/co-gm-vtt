import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { SLUG, bootFixture, castAt, check, conditionsOf, endTurn, fight, idOf, resetSlots, setLevel, shutdownFixture, speedOf, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const DANCE = "Otto's Irresistible Dance";

describe('Level 6 enchantment', () => {
  beforeAll(async () => {
    await bootFixture('level6-enchantment');
    await setLevel(11);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  const dexMode = async (id: string) => (await withDice(0.5, () => rollSavingThrow(SLUG, id, 'dex', 10))).breakdown?.mode;

  check('Irresistible Dance: a failed Wis save — Charmed and dancing: Speed 0, Disadvantage on Dex saves, and attackers have Advantage; a later save ends it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt(DANCE, ['z1'], 6));
    assert.ok(conditionsOf(f, 'z1').includes('Charmed'));
    assert.strictEqual(await speedOf('z1'), 0, 'dancing in place');
    assert.strictEqual(await dexMode('z1'), 'disadvantage');
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'grantAdvantage'), 'attackers have Advantage');
    await withDice(0.999, () => endTurn('z1', 2));
    assert.ok(!conditionsOf(f, 'z1').includes('Charmed') && !getStateEngine(SLUG).hasHookFromSource('z1', DANCE), 'collected itself');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Irresistible Dance: a made save still makes it dance in place until the end of its next turn', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0.999, () => castAt(DANCE, ['z1'], 6));
    assert.ok(!conditionsOf(f, 'z1').includes('Charmed'));
    assert.strictEqual(await speedOf('z1'), 0, 'Speed 0 for now');
    await endTurn('z1', 1);
    await endTurn('z1', 2);
    assert.strictEqual(await speedOf('z1'), 30, 'free after its next turn');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Mass Suggestion: up to twelve creatures each save (Wis) or are Charmed, pursuing her suggestion', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 7 } }); startRound(f);
    await withDice(0, () => castAt('Mass Suggestion', ['z1', 'z2'], 6, { question: 'drop your weapons and dance until sunset' }));
    assert.ok(conditionsOf(f, 'z1').includes('Charmed') && conditionsOf(f, 'z2').includes('Charmed'));
    f.teardown();
  });
});
