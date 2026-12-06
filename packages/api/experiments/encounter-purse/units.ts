// A plain body of each rank against its own purse, per difficulty, by party size and level — whether UNIT_PURSE leaves
// room for a few bricks at any party size without being bottomless.
//   LLM_STUB=1 npx tsx experiments/encounter-purse/units.ts   (from packages/api)
import { poolFor } from '@/dungeon/bossBudget.ts';
import { groupNumbers, unitPurse, unitThreat, TIER_BAND } from '@/dungeon/encounterBudget.ts';
import { modelled } from '@/dungeon/modelledParty.ts';

const none = { hp: 0, ac: 0, hit: 0, dmg: 0, actions: 0 };
for (const size of [1, 4, 6]) for (const L of [1, 5, 10, 20]) {
  const p = modelled(L, size), pool = poolFor(Array<number>(size).fill(L));
  for (const rank of ['minion', 'regular', 'heavy'] as const) {
    const o = { variant: { id: rank, rank, weights: { hp: 1, ac: 1, hit: 1, dmg: 1 } }, role: 'Infantry' as const, ladder: 0 };
    const plain = unitThreat(groupNumbers({ upgrades: none }, o, p), p, pool);
    const four = unitThreat(groupNumbers({ upgrades: { ...none, hp: 2, dmg: 2 } }, o, p), p, pool);
    const purses = (Object.keys(TIER_BAND) as (keyof typeof TIER_BAND)[]).map(t => `${t} ${unitPurse(o, p, pool, t)}`).join(', ');
    console.log(`${size}×L${L} ${rank}: plain ${plain}, +2hp +2dmg ${four} | purses ${purses}`);
  }
}
