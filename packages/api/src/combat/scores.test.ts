// Average Damage per Round: a player's own turns are counted as the fight runs, and the fight's damage over them lands on
// the sheet with the other scores when it ends.
//   LLM_STUB=1 npx vitest run src/combat/scores.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { averageDpr } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { applyDamageToCreature, bumpScore } from '@/combat/runtime/damage.ts';
import { endCombat, tryBeginCombat } from '@/combat/runtime/lifecycle.ts';
import { SLUG, bootFixture, check, fight, idOf, shutdownFixture } from '@/spells/fixture.ts';

describe('Scores', () => {
  beforeAll(async () => { await bootFixture('scores'); });
  afterAll(shutdownFixture);

  check('two turns dealing 10 and 6 is an Average Damage per Round of 8.0', async () => {
    const aria = idOf('Aria');
    await updateCharacter(SLUG, aria, c => ({ ...c, turnsTaken: 0, turnDamage: 0 }));
    const f = fight({ z1: { gx: 3, gy: 5 } });
    // Everyone has rolled and no one was surprised: the fight starts on Aria (initiative 20), through the real turn start.
    Object.assign(f.enc, { expectedParticipantCount: f.enc.turnOrder.length, enemiesReady: true, alertPauseState: 'done' });
    tryBeginCombat(SLUG, f.enc);
    await new Promise(r => setTimeout(r, 500));
    assert.strictEqual(f.enc.scores.get(aria)?.turnsTaken, 1, 'the start of her turn was counted');
    await applyDamageToCreature(SLUG, 'z1', 10, { sourceId: aria });
    bumpScore(SLUG, aria, 'turnsTaken', 1); // her second turn
    await applyDamageToCreature(SLUG, 'z1', 6, { sourceId: aria });
    await endCombat(SLUG, f.enc);
    await new Promise(r => setTimeout(r, 500));
    const c = (await getCharacter(SLUG, aria))!;
    assert.deepStrictEqual([c.turnsTaken, c.turnDamage, averageDpr(c)], [2, 16, 8]);
    f.teardown();
  });

  check('a character who has never had a counted turn has no average yet', async () => {
    assert.strictEqual(averageDpr({}), undefined);
  });
});
