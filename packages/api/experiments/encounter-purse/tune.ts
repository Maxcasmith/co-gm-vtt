// Tunes the encounter purses (encounterBudget.ts DIFFICULTY, UNIT_PURSE): the selfcheck's checklist over levels 1-20,
// party sizes 1-8, every tier and three roster shapes, for each knob setting given — and how often a fight falls short
// of its target because a purse ran out.
//   LLM_STUB=1 npx tsx experiments/encounter-purse/tune.ts   (from packages/api)
import type { EncounterTier, EnemyRole, RosterVariant } from 'shared';
import { poolFor } from '@/dungeon/bossBudget.ts';
import { BRICKS, buyEncounter, checklist, DIFFICULTY, measureFight, roomTarget, TIER_BAND, UNIT_PURSE, type Option } from '@/dungeon/encounterBudget.ts';
import { modelled } from '@/dungeon/modelledParty.ts';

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
const levels = (n: number, L: number) => Array<number>(n).fill(L);

function run(label: string) {
  let total = 0, passed = 0, short = 0, fights = 0;
  const fails = new Map<string, number>(), shortBy = new Map<string, number>();
  for (const [r, opts] of rosters.entries()) for (const tier of TIERS) for (let size = 1; size <= 8; size++) {
    let prev: { share: number; hp: number } | undefined;
    for (let L = 1; L <= 20; L++) {
      const p = modelled(L, size), target = roomTarget(tier, `${tier}-room`);
      const { groups } = buyEncounter(target, poolFor(levels(size, L)), p, opts, tier, size * 2 + 2);
      fights++;
      if (measureFight(groups, opts, p).share < target * 0.9) { short++; shortBy.set(`r${r} size ${size}`, (shortBy.get(`r${r} size ${size}`) ?? 0) + 1); }
      for (const [q, ok] of checklist(tier, groups, opts, p, prev)) { total++; if (ok) passed++; else fails.set(`r${r} ${tier}: ${q}`, (fails.get(`r${r} ${tier}: ${q}`) ?? 0) + 1); }
      prev = measureFight(groups, opts, p);
    }
  }
  console.log(`${label}: ${passed}/${total} (${(100 * passed / total).toFixed(1)}%), short of target ${short}/${fights}`);
  for (const [q, n] of [...fails].sort((a, b) => b[1] - a[1]).slice(0, 5)) console.log(`   ${n}× ${q}`);
  console.log(`   short: ${[...shortBy].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${k}=${n}`).join(', ')}`);
}

// FLAT=x sets every stat brick's curve exponent k to x (prices then rank less steeply).
if (process.env.FLAT) for (const b of ['hp', 'ac', 'hit', 'dmg'] as const) BRICKS[b].k = Number(process.env.FLAT);
// Each argument "kE:kU": the fight's purse × kE, each body's own × kU (against the shipped knobs).
const base = { d: Object.fromEntries(TIERS.map(t => [t, DIFFICULTY[t].mult])), h: UNIT_PURSE.headroom };
for (const arg of process.argv.slice(2).length ? process.argv.slice(2) : ['1:1']) {
  const [kE, kU] = arg.split(':').map(Number) as [number, number];
  // The fight's purse is the difficulty × the pool; the body's is the difficulty × its headroom — so kU rides on the headroom.
  for (const t of TIERS) DIFFICULTY[t].mult = base.d[t]! * kE;
  UNIT_PURSE.headroom = base.h * kU / kE;
  run(`fight ×${kE}, body ×${kU}`);
}
