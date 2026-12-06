// A boss fitted to a purchase (dungeon/bossKit.ts): the VDM's milestone refit must come out exactly as before the GM's
// boss builder (docs/CO-GM.md, chunk 2c) shared its fitting; the GM's own counts fit the same way, uncapped.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOSS_BRICKS, type BossBrick, type Character, type Dungeon, type EnemyStatBlock } from 'shared';
import { fitToPurchase, refitBoss } from '@/dungeon/bossKit.ts';
import { measureParty, poolFor, toNumbers } from '@/dungeon/bossBudget.ts';

const castle = JSON.parse(readFileSync(new URL('../dungeon/fixtures/castle-black.json', import.meta.url), 'utf-8')) as Dungeon;
const count = castle.pendingSpawns!.find(p => p.statBlock.isBoss)!.statBlock;
const hero = (name: string, level: number) => ({
  name, level, class: 'Fighter', classes: [{ class: 'Fighter', level }],
  stats: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, proficiencyBonus: 2 + Math.floor((level - 1) / 4), maxHp: 10 + 8 * level,
  inventory: [{ id: 'ls', type: 'weapon', name: 'Longsword', damage: '1d8', damageType: 'Slashing', range: 5, properties: ['versatile', 'martial'], isFinesse: false, attackBonus: 0 }],
  equipment: { mainHand: 'ls' }, spells: [],
}) as unknown as Character;

describe('refitBoss (the VDM\'s milestone refit)', () => {
  for (const [level, size, lair] of [[3, 4, true], [7, 3, false], [12, 5, true]] as const) {
    it(`is unchanged: level ${level}, ${size} heroes, ${lair ? 'with' : 'no'} lair`, () => {
      const party = Array.from({ length: size }, (_, i) => hero(`H${i}`, level));
      expect(refitBoss(count, party, lair)).toMatchSnapshot();
    });
  }
});

describe('fitToPurchase (the GM\'s counts)', () => {
  const party = [hero('A', 5), hero('B', 5), hero('C', 5)];
  const measure = measureParty(party);
  const counts = (got: Partial<Record<BossBrick, number>>) => ({ ...Object.fromEntries(BOSS_BRICKS.map(b => [b, 0])), ...got }) as Record<BossBrick, number>;
  const fit = (got: Partial<Record<BossBrick, number>>, boss: EnemyStatBlock = count) => {
    const bought = counts(got);
    return fitToPurchase(boss, { pool: poolFor([5, 5, 5]), refund: 0, bought, party: measure }, toNumbers(bought, measure), true);
  };

  it('sets the numbers outright from what was bought', () => {
    const n = toNumbers(counts({ hp: 4, ac: 1 }), measure);
    const { boss } = fit({ hp: 4, ac: 1 });
    expect(boss).toMatchObject({ hp: n.hp, ac: n.ac, multiattack: n.attacks });
    expect(boss.build?.bought.hp).toBe(4);
  });

  it('uses as many written pieces as were bought and keeps the rest spare, so a tier removed loses nothing', () => {
    const written = count.battlefieldActions?.length ?? 0;
    expect(written).toBeGreaterThan(1);
    const { boss } = fit({ setpiece: 1 });
    expect(boss.battlefieldActions).toHaveLength(1);
    expect(boss.build?.spare?.battlefieldActions).toHaveLength(written - 1);
    const back = fit({ setpiece: written }, boss);
    expect(back.boss.battlefieldActions?.map(a => a.name)).toEqual(count.battlefieldActions!.map(a => a.name));
  });

  it('counts past the auto-buy caps: what is bought but not written is missing, for the GM or the AI helper to write', () => {
    const { missing } = fit({ setback: 5, action: 4 });
    expect(missing.setbacks).toBe(5 - (count.setbacks?.length ?? 0));
    expect(missing.actions).toBe(4 - (count.actions?.length ?? 0));
  });

  it('legendary points and resistances are what was bought', () => {
    const { boss } = fit({ legendary: 4, lres: 2 });
    expect(boss.legendaryActions).toBe(4);
    expect(boss.legendaryResistance).toBe(2);
  });
});
