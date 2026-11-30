import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { bootFixture, castAt, check, fight, hpOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

describe('Level 4 necromancy', () => {
  beforeAll(async () => {
    await bootFixture('level4-necromancy');
    await setLevel(7);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Blight: a Con save against 8d8 Necrotic, half on a save; a Plant creature fails outright', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 7, gy: 6 } }, false, {}, { types: { z2: 'Plant' } }); // both within 30 ft startRound(f);
    f.z.z1!.creature!.stats = { ...f.z.z1!.creature!.stats, con: 30 };
    f.z.z2!.creature!.stats = { ...f.z.z2!.creature!.stats, con: 30 };
    await withDice(0.5, () => castAt('Blight', ['z1'], 4)); // 8d8 at 5s = 40; it saves
    assert.strictEqual(hpOf(f, 'z1'), 80, 'half');
    f.aria.refillResources(); await resetSlots();
    await withDice(0.5, () => castAt('Blight', ['z2'], 4));
    assert.strictEqual(hpOf(f, 'z2'), 60, 'a Plant: full, whatever it rolled');
    f.teardown();
  });
});
