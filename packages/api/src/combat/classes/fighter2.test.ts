// Fighter level 2 — Tactical Mind: a failed check (with a known DC) takes +1d10 for a Second Wind use, spent only on a
// success. Action Surge's tests live in auth.integration.selfcheck.ts and creatureKit.selfcheck.ts.
//   LLM_STUB=1 npx vitest run src/combat/classes/fighter2.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { rollSkillCheck } from '@/combat/runtime/rolls.ts';
import { SLUG, bootFixture, check, fight, idOf, shutdownFixture } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const asFighter = (level: number, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Fighter', level, classes: [{ class: 'Fighter', level }], proficiencyBonus: 2, exhaustion: 0,
  stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, skillProficiencies: [], resourceUses: {}, ...extra,
} as Character));
const swLeft = async () => (await getCharacter(SLUG, ARIA))!.resourceUses?.['secondWind'] ?? 2;
const seq = async <T>(values: number[], fn: () => Promise<T>) => { let i = 0; const real = Math.random; Math.random = () => values[i++] ?? 0.5; try { return await fn(); } finally { Math.random = real; } };

describe('Fighter 2', () => {
  beforeAll(async () => { await bootFixture('fighter2'); });
  afterAll(shutdownFixture);

  check('Tactical Mind: a failed Athletics check the d10 rescues succeeds and spends a Second Wind', async () => {
    await asFighter(2);
    const f = fight({ z1: { gx: 6, gy: 5 } });
    const r = await seq([0.45, 0.95], () => rollSkillCheck(SLUG, ARIA, 'Athletics', 15)); // d20 10, then a d10 of 10
    assert.ok(r.succeeded);
    assert.ok(r.breakdown?.modifiers.some(m => m.label === 'Tactical Mind (1d10)' && m.value === 10));
    assert.strictEqual(await swLeft(), 1);
    f.teardown();
  });

  check('Tactical Mind: still failing, the use is kept; a pass, or failing by more than 10, never touches it', async () => {
    await asFighter(2);
    const f = fight({ z1: { gx: 6, gy: 5 } });
    let r = await seq([0.45, 0], () => rollSkillCheck(SLUG, ARIA, 'Athletics', 15)); // 10 + a d10 of 1
    assert.ok(!r.succeeded);
    assert.ok(!r.breakdown?.modifiers.some(m => m.label.startsWith('Tactical Mind')));
    assert.strictEqual(await swLeft(), 2, 'kept');
    r = await seq([0.95], () => rollSkillCheck(SLUG, ARIA, 'Athletics', 15));
    assert.ok(r.succeeded);
    assert.strictEqual(await swLeft(), 2);
    r = await seq([0, 0.95], () => rollSkillCheck(SLUG, ARIA, 'Athletics', 25)); // 1: 24 short
    assert.ok(!r.succeeded);
    assert.strictEqual(await swLeft(), 2);
    f.teardown();
  });

  check('Tactical Mind: not at Fighter 1, not with no Second Wind left', async () => {
    await asFighter(1);
    let r = await seq([0.45, 0.95], () => rollSkillCheck(SLUG, ARIA, 'Athletics', 15));
    assert.ok(!r.succeeded, 'Fighter 1');
    await asFighter(2, { resourceUses: { secondWind: 0 } });
    r = await seq([0.45, 0.95], () => rollSkillCheck(SLUG, ARIA, 'Athletics', 15));
    assert.ok(!r.succeeded, 'no uses');
  });
});
