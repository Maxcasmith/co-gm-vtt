// The boss builder's Price (docs/CO-GM.md, chunk 2c): the party's boss point pool against what the GM bought, brick by
// brick — a score, never a limit, and no brick capped.
import { describe, expect, it } from 'vitest';
import { BOSS_BRICKS, type BossBrick, type Character } from 'shared';
import { brickCost, poolFor, refundFor } from '@/dungeon/bossBudget.ts';
import { priceFor } from './bossPrice.ts';

const hero = (name: string, level = 3) => ({
  name, level, class: 'Fighter', classes: [{ class: 'Fighter', level }],
  stats: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, proficiencyBonus: 2, maxHp: 28,
  inventory: [{ id: 'ls', type: 'weapon', name: 'Longsword', damage: '1d8', damageType: 'Slashing', range: 5, properties: ['versatile', 'martial'], isFinesse: false, attackBonus: 0 }],
  equipment: { mainHand: 'ls' }, spells: [],
}) as unknown as Character;
const party = [hero('A'), hero('B'), hero('C')];
const none = () => Object.fromEntries(BOSS_BRICKS.map(b => [b, 0])) as Record<BossBrick, number>;

describe('priceFor', () => {
  it('the pool is the party\'s; nothing bought spends nothing and every brick shows its first unit\'s cost', () => {
    const p = priceFor(party, none());
    expect(p.pool).toBe(poolFor([3, 3, 3]));
    expect(p.spent).toBe(0);
    expect(p.left).toBe(p.pool);
    expect(p.partySize).toBe(3);
    for (const b of BOSS_BRICKS) expect(p.next[b]).toBe(brickCost(b, 1, p.pool, 3));
  });

  it('each unit costs what the budget prices it at, rising unit by unit', () => {
    const p = priceFor(party, { ...none(), hp: 3, setpiece: 1 });
    const hp = [1, 2, 3].reduce((t, n) => t + brickCost('hp', n, p.pool, 3), 0);
    expect(p.spentOn.hp).toBe(hp);
    expect(p.spentOn.setpiece).toBe(brickCost('setpiece', 1, p.pool, 3));
    expect(p.spent).toBe(hp + p.spentOn.setpiece);
    expect(p.next.hp).toBe(brickCost('hp', 4, p.pool, 3));
  });

  it('goes past the pool and past the auto-buy caps without complaint: left just goes negative', () => {
    const p = priceFor(party, { ...none(), setback: 6, action: 5 });
    expect(p.left).toBeLessThan(0);
    expect(p.left).toBe(p.pool - p.spent);
    expect(p.spentOn.setback).toBeGreaterThan(0);
  });

  it('more bought gives stronger numbers', () => {
    const plain = priceFor(party, none()).numbers;
    const tough = priceFor(party, { ...none(), hp: 6, ac: 2, dmg: 3 }).numbers;
    expect(tough.hp).toBeGreaterThan(plain.hp);
    expect(tough.ac).toBe(plain.ac + 2);
    expect(tough.round).toBeGreaterThan(plain.round);
  });

  it('a weakness the party can use gives points back', () => {
    const weakness = { kind: 'vulnerability' as const, damageType: 'Slashing', lore: 'old wounds' };
    const p = priceFor(party, none(), weakness);
    expect(p.refund).toBe(refundFor(weakness, party, poolFor([3, 3, 3])));
    expect(p.refund).toBeGreaterThan(0);
    expect(p.pool).toBe(poolFor([3, 3, 3]) + p.refund);
  });

  it('no party, no price', () => {
    expect(() => priceFor([], none())).toThrow(/no one/i);
  });
});
