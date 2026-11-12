// The 2024 condition rules the engine used to skip (Info overlay's condition list, 2026-11-12): helpless creatures fail
// Str/Dex saves and are attacked with Advantage, a close hit on a Paralyzed or Unconscious one is a Critical Hit,
// Petrified resists everything, Unconscious is Prone, Incapacitated rolls Initiative with Disadvantage and can't speak.
//   LLM_STUB=1 npx vitest run src/combat/conditions.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { spellComponentBlocker } from 'shared';
import { resolvePlayerAttack } from '@/socketHandlers/combat.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { rollInitiative } from '@/combat/dice.ts';
import { targetModeSources } from '@/combat/conditions/rollModeFor.ts';
import { SLUG, bootFixture, check, fight, hpOf, idOf, shutdownFixture, sleep, spellOf, sword, swings, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const swing = (targetId: string) => resolvePlayerAttack(SLUG, { attackerId: ARIA, attackerName: 'Aria', targetId, weapon: sword as never, actionType: 'action' });
const has = (f: ReturnType<typeof fight>, id: string, name: string) => f.z[id]!.creature!.conditions.some(c => c.name === name);

describe('Conditions', () => {
  beforeAll(() => bootFixture('conditions'));
  afterAll(shutdownFixture);

  check('Paralyzed: Dex saves fail outright, attacks have Advantage, a hit from 5 ft is a Critical Hit', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const top = await withDice(0.999, () => rollSavingThrow(SLUG, 'z1', 'dex', 5));
    assert.ok(top.saved, 'a natural 20 saves when free');
    await applyCondition(SLUG, 'z1', 'Paralyzed', ARIA);
    const held = await withDice(0.999, () => rollSavingThrow(SLUG, 'z1', 'dex', 5));
    assert.ok(!held.saved, 'fails outright');
    assert.ok((await withDice(0.999, () => rollSavingThrow(SLUG, 'z1', 'wis', 5))).saved, 'other saves still roll');
    assert.ok(targetModeSources(f.z.z1!.creature!).some(s => s.label === 'Target Paralyzed' && s.sign === 1));
    f.aria.refillResources();
    await withDice(0.6, () => swing('z1'));
    await sleep(500); // the result reaches the test's socket a beat later
    assert.ok(swings.at(-1)?.hit && swings.at(-1)?.isCrit, 'a 13 that hits from 5 ft crits');
    f.teardown();
  });

  check('Petrified halves damage; Unconscious is Prone', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } });
    await withDice(0.6, () => swing('z1'));
    const plain = 100 - hpOf(f, 'z1');
    await applyCondition(SLUG, 'z2', 'Petrified', ARIA);
    f.aria.refillResources();
    await withDice(0.6, () => swing('z2'));
    assert.strictEqual(100 - hpOf(f, 'z2'), Math.floor(plain / 2), 'resists the sword');
    await applyCondition(SLUG, 'z1', 'Unconscious', ARIA);
    assert.ok(has(f, 'z1', 'Prone'));
    f.teardown();
  });

  check("Incapacitated: Initiative with Disadvantage, and no Verbal spells", async () => {
    assert.strictEqual(rollInitiative({ conditions: [{ name: 'Incapacitated' }] }, []).mode, 'disadvantage');
    const blocker = spellComponentBlocker({ conditions: [{ name: 'Incapacitated' }], inventory: [], equipment: {} } as never, spellOf('Fire Bolt'));
    assert.ok(blocker?.includes('Incapacitated'), String(blocker));
  });
});
