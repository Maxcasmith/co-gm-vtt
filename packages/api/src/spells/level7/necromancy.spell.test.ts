import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { exhaustionLine } from '@/combat/dice.ts';
import { SLUG, bootFixture, castAt, check, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const BEX = idOf('Bex');

describe('Level 7 necromancy', () => {
  beforeAll(async () => {
    await bootFixture('level7-necromancy');
    await setLevel(13);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Finger of Death: a Con save, 7d8 + 30 Necrotic, half on a success', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Finger of Death', ['z1'], 7)); // 7 + 30
    assert.strictEqual(hpOf(f, 'z1'), 63);
    f.teardown();
  });

  check('Resurrection: out of a fight, a hero dead for years comes back with all its Hit Points and -4 to its D20 Tests', async () => {
    await resetSlots();
    const now = await getWorldTimeSecs(SLUG);
    await updateCharacter(SLUG, BEX, c => ({ ...c, currentHp: 0, deathState: 'dead', death: { ...c.death, killedBy: 'old wounds', diedAtSecs: now - 3 * 365 * 86400 } }));
    await castAt('Resurrection', [BEX], 7);
    const back = (await getCharacter(SLUG, BEX))!;
    assert.strictEqual(back.deathState, undefined, 'alive');
    assert.strictEqual(back.currentHp, back.maxHp, 'all its Hit Points');
    assert.deepStrictEqual(exhaustionLine(back).map(l => l.value), [-4]);
    await updateCharacter(SLUG, BEX, c => ({ ...c, revivalPenalty: 0 }));
  });
});
