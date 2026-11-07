// Wards in a fight: each ward in worn armor cuts its dice off damage of its type, itemized; other types, other
// targets and armor left in the pack get nothing.
//   LLM_STUB=1 npx tsx src/combat/stateEngine/hooks/WardHook.selfcheck.ts   (from packages/api)
import assert from 'node:assert';
import { ChainMail, Shield, type Character, type DamageContext } from 'shared';
import { deleteCampaign, writeCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { WardHook } from './WardHook.ts';

const SLUG = '__selfcheck-wards__';
const mail = { ...new ChainMail(), id: 'm', legend: 1800, runes: ['fireWard' as const, 'fireWard' as const] };
const shield = { ...new Shield(), id: 's', legend: 750, runes: ['coldWard' as const] };
const spare = { ...new Shield(), id: 'x', legend: 750, runes: ['thunderWard' as const] };

async function main(): Promise<void> {
  await deleteCampaign(SLUG).catch(() => {});
  await writeCharacter(SLUG, 'c', { id: 'c', name: 'Ana', inventory: [mail, shield, spare], equipment: { body: 'm', offHand: 's' } } as unknown as Character); // only what the hook reads
  const engine = getStateEngine(SLUG);
  engine.register(new WardHook({ id: 'wards:c', ownerId: 'c', source: 'Wards' }));
  const hurt = (extra: Partial<DamageContext>) => engine.trigger('beforeDamage', { sourceId: 'z', targetId: 'c', targetName: 'Ana', amount: 10, damageType: 'Fire', sourceName: 'Fire Bolt', ...extra });

  const real = Math.random;
  Math.random = () => 0.99; // every d4 a 4
  try {
    const burned = await hurt({});
    assert.strictEqual(burned.amount, 2, 'two Fire Wards cut 2d4 off fire damage');
    assert.deepStrictEqual(burned.resistances?.map(r => r.label), ['Fire Ward (reduce 1d4)', 'Fire Ward (reduce 1d4)'], 'each ward itemized');
    assert.strictEqual((await hurt({ damageType: 'Cold' })).amount, 6, "the shield's Frost Ward cuts cold");
    assert.strictEqual((await hurt({ damageType: 'Thunder' })).amount, 10, 'a ward on a shield in the pack does nothing');
    assert.strictEqual((await hurt({ damageType: 'Slashing' })).amount, 10, 'no ward for slashing');
    assert.strictEqual((await hurt({ amount: 3 })).amount, 0, 'never below 0');
    assert.strictEqual((await hurt({ targetId: 'z' })).amount, 10, "someone else's damage is not warded");
  } finally {
    Math.random = real;
    await deleteCampaign(SLUG).catch(() => {});
  }
  console.log('WardHook selfcheck ok');
  process.exit(0);
}

void main();
