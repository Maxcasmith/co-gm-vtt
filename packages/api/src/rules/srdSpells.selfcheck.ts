// Every SRD 5.2.1 spell (shared/rules/srdSpells.ts) names a spell in our catalogue: `npx tsx src/rules/srdSpells.selfcheck.ts` (packages/api).
import assert from 'node:assert';
import { SRD_SPELLS } from 'shared';
import { findSpell } from '../routes/spells.ts';

assert.strictEqual(SRD_SPELLS.size, 339);
const missing = [...SRD_SPELLS].filter(n => !findSpell(n));
assert.deepStrictEqual(missing, [], `SRD spells missing from the catalogue: ${missing.join(', ')}`);
for (const n of ['Fireball', 'Magic Missile', "Tasha's Hideous Laughter", "Bigby's Hand"]) assert.ok(SRD_SPELLS.has(n), n);
for (const n of ['Booming Blade', 'Toll the Dead', 'Silvery Barbs']) assert.ok(!SRD_SPELLS.has(n), `${n} is not SRD`);
console.log('srdSpells.selfcheck: all assertions passed');
