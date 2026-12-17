// The encounter budget: how the shop behaves, then the checklist over levels 1-20, party sizes 1-8 and every tier, on
// the modelled heroes and three rosters of different shapes (a mixed one, a two-variant horde, one led by a commander).
//   LLM_STUB=1 npx tsx src/dungeon/encounterBudget.selfcheck.ts   (from packages/api)
import assert from 'node:assert';
import type { EncounterTier, EnemyRole, RosterVariant } from 'shared';
import { poolFor, wardCut } from './bossBudget.ts';
import { buyEncounter, checklist, DIFFICULTY, encounterPurse, fightThreat, groupNumbers, measureFight, roomTarget, TIER_BAND, unitPurse, unitThreat, type Option } from './encounterBudget.ts';
import { modelled } from './modelledParty.ts';

type Tier = Exclude<EncounterTier, 'none'>;
const TIERS = Object.keys(TIER_BAND) as Tier[];
const even = { hp: 1, ac: 1, hit: 1, dmg: 1 };
const mk = (id: string, rank: RosterVariant['rank'], role: EnemyRole, ladder: number, weights = even): Option => ({ variant: { id, rank, weights }, role, ladder });
const caster = { hp: 0.7, ac: 0.8, hit: 1.2, dmg: 1.1 };
const rosters: Option[][] = [
  [mk('grunt', 'minion', 'Infantry', 1), mk('grunt', 'minion', 'Ranged', 1), mk('adept', 'regular', 'Artillery', 3, caster), mk('adept', 'regular', 'Healer', 3, caster), mk('hulk', 'heavy', 'Brute', 2, { hp: 1.5, ac: 0.6, hit: 1, dmg: 1.2 }), mk('runner', 'regular', 'Cavalry', 1, { hp: 0.9, ac: 1.1, hit: 1, dmg: 1 })],
  [mk('shambler', 'minion', 'Infantry', 0, { hp: 1.4, ac: 0.6, hit: 1, dmg: 1 }), mk('archer', 'regular', 'Ranged', 1)],
  [mk('soldier', 'regular', 'Infantry', 2), mk('soldier', 'regular', 'Commander', 3), mk('beast', 'heavy', 'Brute', 2, { hp: 1.3, ac: 0.9, hit: 1.1, dmg: 1.2 })],
];
const options = rosters[0]!;
const levels = (n: number, L: number) => Array<number>(n).fill(L);

// ── The shop ──
const p4 = modelled(5);
const target = roomTarget('high', 'room-1');
const a = buyEncounter(target, poolFor(levels(4, 5)), p4, options, 'high', 10), b = buyEncounter(target, poolFor(levels(4, 5)), p4, options, 'high', 10);
assert.deepStrictEqual(a, b, 'the same room at the same levels buys the same fight');
assert.strictEqual(target, roomTarget('high', 'room-1'), 'a room\'s target is seeded');
const [lo, hi] = TIER_BAND.high;
assert.ok(target > lo && target < hi, 'a target sits inside its band');
assert.ok(a.groups.every(g => options.some(o => o.variant.id === g.variant && o.role === g.role)), 'only a role its variant may fill');
assert.ok(a.groups.every(g => g.upgrades.actions <= options.find(o => o.variant.id === g.variant && o.role === g.role)!.ladder), 'never more pieces than its ladder holds');
const share = measureFight(a.groups, options, p4).share;
assert.ok(share >= target * 0.9 && share <= hi, `it reaches its target and stays in its band (${share.toFixed(2)} for ${target.toFixed(2)})`);
const capped = buyEncounter(roomTarget('deadly', 'x'), poolFor(levels(6, 20)), modelled(20, 6), options, 'deadly', 3);
assert.ok(capped.groups.reduce((t, g) => t + g.count, 0) <= 3, 'never more bodies than the room holds');
const cast = buyEncounter(0.01, poolFor(levels(4, 5)), p4, options, 'low', 8, [options[4]!]);
assert.ok(cast.groups.some(g => g.variant === 'hulk' && g.count >= 1), 'the story\'s fighter is bought whatever it costs');
assert.ok(new Set(buyEncounter(roomTarget('moderate', 'x'), poolFor(levels(4, 3)), modelled(3), options, 'moderate', 10).groups.map(g => g.role)).size >= 2, 'two roles above low');
// It always stops: one weak body can't reach a hard target, and steps past a stat's cap (to-hit 95%, damage 45% of a
// hero's HP) were once bought forever, which froze the server.
for (const size of [1, 2, 4]) for (const L of [1, 4, 10]) for (const rank of ['minion', 'regular', 'heavy'] as const) for (const hp of [0.5, 1, 1.5]) for (const tier of TIERS) for (const seed of ['a', 'b', 'c']) {
  buyEncounter(roomTarget(tier, seed), poolFor(levels(size, L)), modelled(L, size), [mk('lone', rank, 'Infantry', 0, { ...even, hp })], tier, 1);
}
// A soft variant buys toughness, not armour: the same rank and role, its AC weight low against high.
const soft = mk('soft', 'regular', 'Infantry', 0, { hp: 1.4, ac: 0.6, hit: 1, dmg: 1 }), hard = mk('hard', 'regular', 'Infantry', 0, { hp: 0.8, ac: 1.4, hit: 1, dmg: 1 });
for (const L of [3, 10, 17]) {
  const pool = poolFor(levels(4, L)), t = roomTarget('deadly', 'w');
  const s = buyEncounter(t, pool, modelled(L), [soft], 'deadly', 4).groups[0]!, h = buyEncounter(t, pool, modelled(L), [hard], 'deadly', 4).groups[0]!;
  assert.ok(s.upgrades.ac <= h.upgrades.ac && s.upgrades.hp >= h.upgrades.hp, `L${L}: weights steer the bricks (soft ${JSON.stringify(s.upgrades)}, hard ${JSON.stringify(h.upgrades)})`);
}

// ── The purses: threat, in points of the party's pool ──
const pool5 = poolFor(levels(4, 5));
assert.ok(TIERS.every((t, i) => i === 0 || encounterPurse(pool5, t) > encounterPurse(pool5, TIERS[i - 1]!)), 'a harder fight has the bigger purse');
assert.strictEqual(DIFFICULTY.high.mult, 1, 'Hard is the pool itself');
assert.ok(a.spent <= a.budget && a.spent > 0, `a fight spends inside its purse (${a.spent} of ${a.budget})`);
const as = (rank: RosterVariant['rank']) => ({ variant: { id: rank, rank, weights: { hp: 1, ac: 1, hit: 1, dmg: 1 } }, role: 'Infantry' as EnemyRole });
assert.ok(unitPurse(as('heavy'), p4, pool5, 'high') > unitPurse(as('regular'), p4, pool5, 'high') && unitPurse(as('regular'), p4, pool5, 'deadly') > unitPurse(as('regular'), p4, pool5, 'high'), "a unit's purse grows with its rank and the difficulty");
// A body with nothing bought fits its own purse — weak or strong template, any party size and level, Easy included —
// and Hard leaves it room to grow.
for (const size of [1, 2, 4, 6]) for (const L of [1, 5, 10, 20]) for (const rank of ['minion', 'regular', 'heavy'] as const) for (const w of [0.5, 1, 1.5]) {
  const p = modelled(L, size), pool = poolFor(levels(size, L)), o = { variant: { id: rank, rank, weights: { hp: w, ac: w, hit: w, dmg: w } }, role: 'Infantry' as EnemyRole, ladder: 0 };
  const plain = unitThreat(groupNumbers({ upgrades: { hp: 0, ac: 0, hit: 0, dmg: 0, actions: 0 } }, o, p), p, pool);
  assert.ok(plain <= unitPurse(o, p, pool, 'low') && plain * 2 <= unitPurse(o, p, pool, 'high') + 1, `${size}×L${L} ${rank}: plain ${plain}, Easy ${unitPurse(o, p, pool, 'low')}, Hard ${unitPurse(o, p, pool, 'high')}`);
}
// Action economy: two of a kind threaten at least twice one, and a crowd far more than its count.
const grunt = groupNumbers({ upgrades: { hp: 0, ac: 0, hit: 0, dmg: 0, actions: 0 } }, options[0]!, p4);
const one = unitThreat(grunt, p4, pool5), two = fightThreat([{ numbers: grunt, count: 2 }], p4, pool5), crowd = fightThreat([{ numbers: grunt, count: 20 }], p4, pool5);
assert.ok(two >= 2 * one && crowd > 20 * one * 3, `bodies compound (one ${one}, two ${two}, twenty ${crowd})`);

// ── The checklist ──
let total = 0, passed = 0;
const failures = new Map<string, number>();
for (const [r, opts] of rosters.entries()) for (const tier of TIERS) for (let size = 1; size <= 8; size++) {
  let prev: { share: number; hp: number } | undefined;
  for (let L = 1; L <= 20; L++) {
    const p = modelled(L, size);
    const { groups } = buyEncounter(roomTarget(tier, `${tier}-room`), poolFor(levels(size, L)), p, opts, tier, size * 2 + 2);
    for (const [q, ok] of checklist(tier, groups, opts, p, prev)) {
      total++;
      if (ok) passed++;
      else failures.set(`roster ${r} ${tier}: ${q}`, (failures.get(`roster ${r} ${tier}: ${q}`) ?? 0) + 1);
    }
    prev = measureFight(groups, opts, p);
  }
}
// Wards are paid for like AC: a body's numbers carry the party's, and a blow of a warded type is fitted that much higher.
const warded = groupNumbers({ upgrades: { hp: 0, ac: 0, hit: 0, dmg: 0, actions: 0 } }, options[0]!, { ...p4, wards: { fire: 2.5 } });
assert.deepStrictEqual([wardCut(warded.wards, 'Fire'), wardCut(warded.wards, 'Slashing'), wardCut(warded.wards, undefined), wardCut(undefined, 'Fire')], [2.5, 0, 0, 0], 'only the warded type, any case');

console.log(`encounter checklist: ${passed}/${total}`);
for (const [q, n] of [...failures].sort((x, y) => y[1] - x[1]).slice(0, 15)) console.log(`  ${n}× ${q}`);
console.log('encounterBudget selfcheck OK');
