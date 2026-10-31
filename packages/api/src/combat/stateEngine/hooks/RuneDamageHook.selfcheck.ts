// Runes in a fight: a weapon hit adds each rune's own dice, itemized; a spell (no weaponId) and a Graze (missed) get none.
//   LLM_STUB=1 npx tsx src/combat/stateEngine/hooks/RuneDamageHook.selfcheck.ts   (from packages/api)
import assert from 'node:assert';
import type { Character, DamageContext, Weapon } from 'shared';
import { deleteCampaign, writeCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { RuneDamageHook } from './RuneDamageHook.ts';

const SLUG = '__selfcheck-runes__';
const sword: Weapon = { id: 'w', type: 'weapon', name: 'Longsword', description: '', quantity: 1, damage: '1d8', damageType: 'Slashing', attackBonus: 2, legend: 500, runes: ['fire', 'fire'], range: 5, properties: [], isFinesse: false };

async function main(): Promise<void> {
  await deleteCampaign(SLUG).catch(() => {});
  await writeCharacter(SLUG, 'c', { id: 'c', name: 'Ana', inventory: [sword], equipment: { mainHand: 'w' } } as unknown as Character); // only what the hook reads
  const engine = getStateEngine(SLUG);
  engine.register(new RuneDamageHook({ id: 'runes:c', ownerId: 'c', source: 'Runes' }));
  const hit = (extra: Partial<DamageContext>) => engine.trigger('beforeDamage', { sourceId: 'c', targetId: 'z', targetName: 'Zombie', amount: 5, damageType: 'Slashing', sourceName: 'Longsword', ...extra });

  const real = Math.random;
  Math.random = () => 0.99; // every d4 a 4
  try {
    const struck = await hit({ weaponId: 'w' });
    assert.strictEqual(struck.amount, 13, 'two Fire Runes add 2d4 to a weapon hit');
    assert.deepStrictEqual(struck.bonusSources?.map(b => [b.sourceName, b.amount, b.damageType]), [['Fire Rune', 4, 'Fire'], ['Fire Rune', 4, 'Fire']], 'each rune itemized in its own type');
    assert.strictEqual((await hit({})).amount, 5, 'a spell (no weaponId) gets no rune damage');
    assert.strictEqual((await hit({ weaponId: 'w', missed: true })).amount, 5, 'a Graze gets no rune damage');
    assert.strictEqual((await hit({ weaponId: 'unarmed-strike' })).amount, 5, 'a weapon not in the pack gets none');
  } finally {
    Math.random = real;
    await deleteCampaign(SLUG).catch(() => {});
  }
  console.log('RuneDamageHook selfcheck ok');
  process.exit(0);
}

void main();
