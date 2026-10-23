// The boss budget against the 15-question checklist, levels 1-20, four modelled heroes (a typical fighter / rogue /
// cleric / wizard, magic items by tier). Plus measureHero on a real-shaped multiclass sheet.
//   LLM_STUB=1 npx tsx src/dungeon/bossBudget.selfcheck.ts   (from packages/api)
import assert from 'node:assert';
import type { Character, PartyMeasure } from 'shared';
import { buy, checklist, expectFight, measureHero, measureParty, poolFor, refundFor, theirDamage, toNumbers } from './bossBudget.ts';

const lerp = (pts: [number, number][], x: number) => {
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i]!, [x1, y1] = pts[i + 1]!;
    if (x >= x0 && x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return pts.at(-1)![1];
};
function modelled(L: number, size = 4): PartyMeasure {
  const heroHp = 10 + 6.5 * (L - 1);
  const magic = +(L >= 5) + +(L >= 11) + +(L >= 17);
  return {
    size, hp: size * heroHp, heroHp,
    ac: 15 + +(L >= 5) + +(L >= 10) + +(L >= 15) + +(L >= 17),
    hit: 2 + Math.floor((L - 1) / 4) + (L < 4 ? 3 : L < 8 ? 4 : 5) + magic + +(L >= 11),
    save: 2 + Math.floor(L / 4) + magic,
    dpr: size * lerp([[1, 8], [5, 20], [11, 38], [17, 60], [20, 75]], L),
    damageTypes: { Slashing: 1 },
  };
}

let total = 0;
let prev: { numbers: ReturnType<typeof toNumbers>; got: ReturnType<typeof buy> } | undefined;
const failures: string[] = [];
for (let L = 1; L <= 20; L++) {
  const p = modelled(L);
  const pool = poolFor([L, L, L, L]);
  const got = buy(pool);
  const b = toNumbers(got, p);
  const checks = checklist(L, pool, got, b, p, prev);
  const score = checks.filter(c => c[1]).length;
  total += score;
  const f = expectFight(b, p);
  if (score < checks.length) failures.push(`L${L}: ${checks.filter(c => !c[1]).map(c => c[0]).join('; ')} (${f.rounds.toFixed(1)} rds, ${Math.round(f.share * 100)}%)`);
  if (process.env.DETAIL) console.log(`L${L} pool ${pool} HP ${b.hp} AC ${b.ac} +${b.hit} DC ${b.dc} round ${b.round.toFixed(1)}x${b.attacks} act ${got.action} bf ${got.setpiece} sb ${got.setback} res ${got.resist} leg ${got.legendary} lres ${got.lres} lair ${got.lair} | ${f.rounds.toFixed(1)} rds ${Math.round(f.share * 100)}% | ${score}/10`);
  prev = { numbers: b, got };
}
console.log(`bossBudget checklist: ${total}/300${failures.length ? `\n  ${failures.join('\n  ')}` : ''}`);
assert.ok(total >= 285, 'the curve keeps bosses in the band, and gives them their legendary and lair jobs, at every level');

// Four level 1s get the 1200 the pool was tuned from; a level 20 party's pool still grows past level 19's.
assert.strictEqual(poolFor([1, 1, 1, 1]), 1200);
assert.ok(poolFor([20, 20, 20, 20]) > poolFor([19, 19, 19, 19]));

// A real-shaped sheet: a Fighter/Wizard/Barbarian at level 3, Str 18, a longsword — one swing, as combat runs it
// (no Extra Attack, no versatile die yet), raging.
const gia = {
  name: 'Test', level: 3, class: 'Fighter', classes: [{ class: 'Fighter', level: 1 }, { class: 'Wizard', level: 1 }, { class: 'Barbarian', level: 1 }],
  stats: { str: 18, dex: 11, con: 18, int: 15, wis: 15, cha: 13 }, proficiencyBonus: 2, maxHp: 32, fightingStyle: 'Defense',
  inventory: [{ id: 'ls', type: 'weapon', name: 'Longsword', damage: '1d8', damageType: 'Slashing', range: 5, properties: ['versatile', 'martial'], isFinesse: false, attackBonus: 0 }],
  equipment: { mainHand: 'ls' }, spells: [],
} as unknown as Character;
const h = measureHero(gia);
assert.deepStrictEqual([h.hp, h.hit, h.dpr, h.type], [32, 6, 4.5 + 4 + 2, 'Slashing'], 'a longsword swing: 1d8 + Str 4 + Rage 2, +6 to hit');

// Its weakness gives back what it's worth against them: weak to their own damage type is a big refund, to one they
// never deal nothing; a condition only if one of them can lay it (Prone: anyone can shove); never past a quarter.
assert.strictEqual(refundFor({ kind: 'vulnerability', damageType: 'Slashing', lore: '' }, [gia], 1200), 210, 'all their damage: 1200 x 1.0 x 0.35 (its stat share) x 0.5');
assert.strictEqual(refundFor({ kind: 'vulnerability', damageType: 'Radiant', lore: '' }, [gia], 1200), 0, 'nobody deals radiant');
assert.strictEqual(refundFor({ kind: 'condition', condition: 'Prone', lore: '' }, [gia], 1200), 96);
assert.strictEqual(refundFor({ kind: 'condition', condition: 'Charmed', lore: '' }, [gia], 1200), 0, 'nobody can charm it');
assert.strictEqual(refundFor(undefined, [gia], 1200), 0);
// It never resists what they mostly deal.
assert.deepStrictEqual(theirDamage(measureParty([gia])), ['Slashing']);
console.log('bossBudget selfcheck OK');
