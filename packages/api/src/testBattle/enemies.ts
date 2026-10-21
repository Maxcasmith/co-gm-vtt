import { randomUUID } from 'crypto';
import { PICKABLE_ROLES } from 'shared';
import type { CharacterStats, EnemyRole, EnemyStatBlock, TestBattleTeam } from 'shared';

type PickableRole = typeof PICKABLE_ROLES[number];
import { ROLE_TEMPLATES, tacticsForRole } from '../combat/ai/roleTemplates.ts';

// Generic CR-1-ish baselines per role — the Test Battle's stand-in for the encounter model. Combat
// behaviour comes from the role's template (tactics + example actions), exactly as generated blocks get it.
const BASELINE: Record<PickableRole, { hp: number; ac: number; speed: number; bonus: number; damage: string; range?: number }> = {
  Infantry:  { hp: 30, ac: 14, speed: 30, bonus: 4, damage: '1d8+2' },
  Brute:     { hp: 50, ac: 12, speed: 30, bonus: 5, damage: '2d6+3' },
  Cavalry:   { hp: 40, ac: 13, speed: 50, bonus: 4, damage: '1d10+2' },
  Ranged:    { hp: 25, ac: 13, speed: 30, bonus: 5, damage: '1d6+3', range: 80 },
  Artillery: { hp: 22, ac: 12, speed: 30, bonus: 5, damage: '2d6', range: 120 },
  Conjurer:  { hp: 20, ac: 11, speed: 30, bonus: 3, damage: '1d4+1', range: 30 },
  Commander: { hp: 40, ac: 15, speed: 30, bonus: 5, damage: '1d8+3' },
  Healer:    { hp: 24, ac: 12, speed: 30, bonus: 3, damage: '1d6' },
  Civilian:  { hp: 6, ac: 10, speed: 30, bonus: 2, damage: '1d2' },
};

const ADJECTIVES = ['blue', 'grumpy', 'swift', 'rusty', 'sleepy', 'bristly', 'pale', 'cunning', 'mossy', 'ashen', 'jolly', 'feral'];
const ANIMALS = ['turtle', 'badger', 'heron', 'newt', 'ferret', 'moth', 'stoat', 'toad', 'wren', 'boar', 'carp', 'lynx'];

const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)]!;

/** "<Role> adjective-animal" — the role first, so a token reads as what it is at a glance. */
export function randomName(role: EnemyRole, taken: ReadonlySet<string>): string {
  for (let i = 0; i < 50; i++) {
    const name = `${role} ${pick(ADJECTIVES)}-${pick(ANIMALS)}`;
    if (!taken.has(name)) return name;
  }
  return `${role} ${pick(ADJECTIVES)}-${pick(ANIMALS)}-${randomUUID().slice(0, 4)}`;
}

const STATS: CharacterStats = { str: 12, dex: 12, con: 12, int: 8, wis: 10, cha: 8 };

export function buildEnemy(role: PickableRole, name: string): EnemyStatBlock {
  const b = BASELINE[role];
  return {
    id: randomUUID(),
    name,
    size: 'Medium',
    cr: 1,
    hp: b.hp,
    ac: b.ac,
    speed: b.speed,
    stats: { ...STATS },
    attacks: [{ name: b.range ? 'Ranged Attack' : 'Strike', bonus: b.bonus, damage: b.damage, ...(b.range ? { range: b.range } : {}) }],
    role,
    actions: structuredClone(ROLE_TEMPLATES[role].exampleActions),
    tactics: tacticsForRole(role),
  };
}

/** One stat block per counted enemy, grouped by the team that fields it. A boss is never counted — it's picked (bosses.ts). */
export function buildTeams(teams: TestBattleTeam[]): { teamId: string; statBlock: EnemyStatBlock }[] {
  const taken = new Set<string>();
  return teams.flatMap(team => (Object.entries(team.counts) as [EnemyRole, number][]).filter((e): e is [PickableRole, number] => (PICKABLE_ROLES as readonly EnemyRole[]).includes(e[0])).flatMap(([role, count]) =>
    Array.from({ length: Math.max(0, Math.min(20, Math.floor(count))) }, () => {
      const name = randomName(role, taken);
      taken.add(name);
      return { teamId: team.id, statBlock: buildEnemy(role, name) };
    })));
}
