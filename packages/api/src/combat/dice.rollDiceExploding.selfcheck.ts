// Sorcerous Burst's "roll an 8 on a d8, add another d8" rider, capped by the spellcasting modifier.
//   npx tsx src/combat/dice.rollDiceExploding.selfcheck.ts   (from packages/api)
import assert from 'node:assert';
import type { EffectSpec } from 'shared';
import { rollDiceExploding, rollApplicableDamage } from './dice.ts';

/** Math.random stub: each call returns the next scripted face of a d8 (1-8). */
function scripted(faces: number[], size = 8): () => void {
  const real = Math.random;
  let i = 0;
  Math.random = () => ((faces[i++] ?? 1) - 1) / size + 0.001;
  return () => { Math.random = real; };
}

let restore = scripted([8, 8, 8, 3]);
assert.deepStrictEqual(rollDiceExploding('1d8', 2), { total: 8 + 8 + 8, faces: [8, 8, 8] }, 'a max die explodes, and so can the extra one, up to the cap');
restore();

restore = scripted([8, 5]);
assert.deepStrictEqual(rollDiceExploding('1d8', 3), { total: 13, faces: [8, 5] }, 'a non-max extra die stops the chain');
restore();

restore = scripted([8, 4]);
assert.deepStrictEqual(rollDiceExploding('1d8', 0), { total: 8, faces: [8] }, 'a modifier of 0 (or less) never explodes');
restore();

restore = scripted([8, 8, 2, 2]);
assert.strictEqual(rollDiceExploding('2d8', 1).total, 8 + 8 + 2, 'two dice share one extra');
restore();

// Through the spell path: only effects flagged explodeOnMaxDie explode, using the caster's modifier.
const burst: EffectSpec = { type: 'damage', damageType: 'Thunder', explodeOnMaxDie: true, scaling: { mode: 'cantrip', base: '1d8', tiers: [] } };
const plain: EffectSpec = { type: 'damage', damageType: 'Thunder', scaling: { mode: 'cantrip', base: '1d8', tiers: [] } };
restore = scripted([8, 8, 5]);
assert.strictEqual(rollApplicableDamage([burst], 'Humanoid', 1, 0, undefined, 2)?.total, 8 + 8 + 5);
restore();
restore = scripted([8, 8, 5]);
assert.strictEqual(rollApplicableDamage([plain], 'Humanoid', 1, 0, undefined, 2)?.total, 8, 'unflagged spells are unchanged');
restore();

console.log('dice.rollDiceExploding.selfcheck: all assertions passed');
