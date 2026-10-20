// Runnable check for establishments — `npx tsx src/establishments/index.selfcheck.ts` from packages/api.
// Asserts: same seed rolls the same, picks never repeat, out-of-range totals clamp to the ends; every type's tables
// cover their dice; world-gen Kinds map to the right type; prices scale by lifestyle (RAW lodging doesn't); a vibe holds
// within a band of the day; a profile carries its Kind line.
import assert from 'node:assert';
import { seededRandom } from 'shared';
import { roll, rowFor, tableProblems, type Table } from './roll.ts';
import { TYPES, coins, priced, renderProfile, rollEstablishment, typeById, typeOf, vibeAt } from './index.ts';
import { entityField } from '@/townMap.ts';
import { CLOSED, HOOK, LIFESTYLE, LIFESTYLES, SHARED_TABLES } from './tables/shared.ts';

const t: Table = { name: 'test', dice: '2d6', picks: 3, rows: [[2, 4, 'a'], [5, 6, 'b'], [7, 7, 'c'], [8, 9, 'd'], [10, 12, 'e']] };
assert.deepStrictEqual(tableProblems(t), []);
assert.deepStrictEqual(roll(t, seededRandom('x')), roll(t, seededRandom('x')), 'same seed, same roll');
for (let i = 0; i < 200; i++) {
  const got = roll(t, seededRandom(`s${i}`));
  assert.strictEqual(new Set(got).size, 3, 'picks are distinct');
}
assert.strictEqual(rowFor(t, 40)[2], 'e');
assert.strictEqual(rowFor(t, -3)[2], 'a');
assert.ok(tableProblems({ name: 'gap', dice: '2d4', rows: [[2, 3, 'a'], [5, 8, 'b']] }).length, 'gap caught');
assert.ok(tableProblems({ name: 'flat', dice: '1d4', rows: [[1, 4, 'a']] }).length, 'flat die caught');

assert.deepStrictEqual([LIFESTYLE, HOOK, CLOSED, ...SHARED_TABLES].flatMap(tableProblems), [], 'shared tables cover their dice');
assert.strictEqual(new Set(TYPES.map(e => e.type)).size, TYPES.length, 'type ids are unique');
for (const e of TYPES) {
  assert.deepStrictEqual([e.vibe, ...e.tables].flatMap(tableProblems), [], `${e.type} tables cover their dice`);
  assert.ok(e.tables.length >= 8, `${e.type} has at least 8 tables`);
  assert.strictEqual(e.busy.length, 6, `${e.type} busy has a value per band`);
  assert.strictEqual(typeOf(e.type.replace(/-/g, ' '))?.type, e.type, `"${e.type}" names itself`);
  for (const tier of ['town', 'city', 'capital'] as const) {
    const est = rollEstablishment(`seed:${e.type}:${tier}`, e, tier);
    assert.deepStrictEqual(est, rollEstablishment(`seed:${e.type}:${tier}`, e, tier), 'same seed, same place');
    assert.ok(!est.facts.some(([, v]) => /[{}]/.test(v)), `${e.type}: every price token resolved — ${est.facts.find(([, v]) => /[{}]/.test(v))?.[1]}`);
    if (e.lifestyle) assert.ok(LIFESTYLES.indexOf(est.lifestyle) >= LIFESTYLES.indexOf(e.lifestyle[0]) && LIFESTYLES.indexOf(est.lifestyle) <= LIFESTYLES.indexOf(e.lifestyle[1]), `${e.type} lifestyle clamped`);
  }
}

// Words players and world gen use (Kinds seen in real campaigns).
for (const [words, type] of [['coaching inn', 'inn'], ["Hunters' inn", 'inn'], ['tavern', 'tavern'], ['the bakery', 'bakery'], ['boarding house', 'boarding-house'],
  ['temple', 'temple'], ['shrine', 'shrine'], ['the blacksmith', 'smithy'], ['Chandlery and warehouse', 'chandlery'], ['barracks', 'watch-house'], ['Toll house and ledger room', 'town-hall'], ['townhouse', 'townhouse'], ['winch tower', undefined], ['a little house', 'cottage']] as const) {
  assert.strictEqual(typeOf(words)?.type, type, `"${words}" → ${type}`);
}

// Prices: RAW lodging by tier, everything else scaled.
assert.strictEqual(priced('{inn} a night, {meal}', 'Comfortable'), '8 sp a night, 2 sp');
assert.strictEqual(priced('{4 cp}', 'Aristocratic'), '8 cp');
assert.strictEqual(priced('{15 gp}', 'Comfortable'), '19 gp');
assert.strictEqual(priced('{2 gp}', 'Comfortable'), '2 gp 5 sp');
assert.strictEqual(priced('{1,000 gp}', 'Modest'), '1000 gp');
assert.strictEqual(priced('{10 gp}', 'Squalid'), '5 gp');
assert.strictEqual(coins(1234), '12 gp');

// Vibe: the same band of the same day, the same mood; open/closed follows the hours.
const tavern = typeById('tavern')!;
const day = 86400 * 3;
assert.strictEqual(vibeAt('v', tavern, day + 18 * 3600).vibe, vibeAt('v', tavern, day + 20 * 3600).vibe, 'one band, one vibe');
assert.strictEqual(vibeAt('v', tavern, day + 18 * 3600).band, 'evening');
assert.ok(CLOSED.rows.some(r => r[2] === vibeAt('v', tavern, day + 9 * 3600).vibe), 'a tavern is shut at 9 in the morning');
assert.ok(!CLOSED.rows.some(r => r[2] === vibeAt('v', tavern, day + 1 * 3600).vibe), 'open past midnight (hours wrap)');

const md = renderProfile(rollEstablishment('p', tavern, 'town'), 'Tavern off Market Square', 'saundersfoot');
assert.strictEqual(entityField(md, 'Kind'), 'tavern');
assert.ok(md.includes('**In:** [[saundersfoot]]') && md.includes('[[PLACE_NAME:'));

console.log('establishments selfcheck ok');
