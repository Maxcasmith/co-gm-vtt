// Weapon Mastery end to end on the spell fixture's real server: each property does its thing on a mastered kind's hit
// (or Graze's miss), and nothing on a kind Aria hasn't picked.
//   LLM_STUB=1 npx vitest run src/combat/weaponMastery.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Weapon } from 'shared';
import { srdWeapon } from 'shared';
import { fightOf, getStateEngine } from '@/state.ts';
import { updateCharacter } from '@/storage.ts';
import { effectiveSpeedFor } from '@/combat/runtime/statusEffects.ts';
import { hookAttackModeSources } from '@/combat/stateEngine/attackModeSources.ts';
import { resolvePlayerAttack } from '@/socketHandlers/combat.ts';
import { SLUG, bootFixture, check, dungeon, fight, hpOf, idOf, shutdownFixture, sleep, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const weapon = (kind: string) => ({ ...srdWeapon(kind), type: 'weapon' }) as Weapon;
const aria = () => fightOf(SLUG, ARIA)!.findParticipant(ARIA)!;
/** Aria's action back, as at the start of a turn. */
const fresh = () => aria().refillResources();
const swing = (targetId: string, kind: string, extra: Partial<Parameters<typeof resolvePlayerAttack>[1]> = {}) =>
  resolvePlayerAttack(SLUG, { attackerId: ARIA, attackerName: 'Aria', targetId, weapon: weapon(kind), actionType: 'action', ...extra });
// Every d20 13 (hits AC 8, zombies fail any save) / every d20 1 (misses).
const HIT = 0.6, MISS = 0;

describe('Weapon Mastery', () => {
  beforeAll(async () => {
    await bootFixture('weapon-mastery');
    // Str 16 (+3), so Graze and Topple's DC have a modifier to work with. Rapier stays unpicked.
    await updateCharacter(SLUG, ARIA, c => ({
      ...c, stats: { ...c.stats, str: 16 },
      featureChoices: { 'Weapon Mastery': ['Greatsword', 'Greataxe', 'Longsword', 'Club', 'Maul', 'Warhammer', 'Shortsword', 'Dagger'] },
    }));
  });
  afterAll(shutdownFixture);

  check('Graze: a miss still deals the Strength modifier; an unpicked kind does nothing', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    fresh();
    await withDice(MISS, () => swing('z1', 'Greatsword'));
    assert.strictEqual(hpOf(f, 'z1'), 97, 'Str +3 on the miss');
    fresh();
    await withDice(MISS, () => swing('z1', 'Glaive'));
    assert.strictEqual(hpOf(f, 'z1'), 97, 'Glaive is Graze too, but not mastered');
    f.teardown();
  });

  check('Topple knocks Prone on a failed CON save; Push shoves 10 ft', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    fresh();
    await withDice(HIT, () => swing('z1', 'Maul'));
    assert.ok(f.z.z1!.creature!.conditions.some(c => c.name === 'Prone'), 'Prone');
    fresh();
    await withDice(HIT, () => swing('z1', 'Warhammer'));
    assert.deepStrictEqual(dungeon.positions!.z1, { gx: 5, gy: 5 }, 'pushed two cells straight back');
    f.teardown();
  });

  check('Sap, Slow and Vex put their hooks on the right creature', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 4 } });
    const engine = getStateEngine(SLUG);
    fresh();
    await withDice(HIT, () => swing('z1', 'Longsword'));
    assert.ok(hookAttackModeSources(engine, 'z1', ARIA, 'weapon').some(s => s.sign === -1 && s.label === 'Sap'), 'Sap: z1 attacks at Disadvantage');
    fresh();
    await withDice(HIT, () => swing('z1', 'Club'));
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 20, 'Slow: -10 ft');
    fresh();
    await withDice(HIT, () => swing('z1', 'Club'));
    assert.strictEqual(await effectiveSpeedFor(SLUG, 'z1', 30), 20, "Slow doesn't stack");
    fresh();
    await withDice(HIT, () => swing('z1', 'Shortsword'));
    assert.ok(hookAttackModeSources(engine, ARIA, 'z1', 'weapon').some(s => s.sign === 1), 'Vex: Advantage against z1');
    assert.ok(!hookAttackModeSources(engine, ARIA, 'z2', 'weapon').some(s => s.sign === 1), '…and nobody else');
    f.teardown();
  });

  check('Cleave: a hit carries a free swing into a second adjacent foe, once a turn, without its Strength bonus', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } });
    fresh();
    await withDice(HIT, () => swing('z1', 'Greataxe'));
    await sleep(300);
    // d12 at 0.6 → 8; +3 Str on the first swing, none on the Cleave.
    assert.strictEqual(hpOf(f, 'z1'), 89);
    assert.strictEqual(hpOf(f, 'z2'), 92, 'cleaved, no Str bonus');
    assert.strictEqual(aria().actionsRemaining, 0, 'the Cleave cost nothing more');
    aria().actionsRemaining = 1;
    await withDice(HIT, () => swing('z1', 'Greataxe'));
    assert.strictEqual(hpOf(f, 'z2'), 92, 'once a turn');
    f.teardown();
  });

  check('Nick: after the Attack action, the off-hand swing costs no Bonus Action — once a turn', async () => {
    const f = fight({ z1: { gx: 3, gy: 5 } });
    fresh();
    const offhand = { isOffhand: true, actionType: 'bonusAction' as const };
    await withDice(HIT, () => swing('z1', 'Dagger', offhand));
    assert.strictEqual(aria().bonusActionsRemaining, 0, 'no Attack action yet: the ordinary Bonus Action');
    fresh();
    await withDice(HIT, () => swing('z1', 'Shortsword'));
    await withDice(HIT, () => swing('z1', 'Dagger', offhand));
    assert.strictEqual(aria().bonusActionsRemaining, 1, 'Nick: part of the Attack action');
    await withDice(HIT, () => swing('z1', 'Dagger', offhand));
    assert.strictEqual(aria().bonusActionsRemaining, 0, 'a second one is a Bonus Action again');
    f.teardown();
  });
});
