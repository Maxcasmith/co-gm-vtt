// Setbacks ("phase 2") end to end on the spell fixture's real server: thresholds by CR, each fires once in order, and
// each effect does what the table is told.
//   LLM_STUB=1 npx vitest run src/combat/setback.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { EnemyStatBlock, Setback } from 'shared';
import { getStateEngine } from '@/state.ts';
import { Creature } from '@/domain/creature.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { setbackCount, setbackThresholds } from '@/combat/setback.ts';
import { SLUG, beginTurn, bootFixture, check, fight, idOf, shutdownFixture, withDice } from '@/spells/fixture.ts';

const mist: Setback = { line: 'Green mist pours out.', effect: { kind: 'hazard', save: 'con', dc: 15, damage: '2d4', damageType: 'Poison' } };
const host: Setback = { line: 'Help arrives.', effect: { kind: 'reinforcements', count: 2 } };
const rage: Setback = { line: 'It howls.', effect: { kind: 'enrage' } };

function bossFight(extra: Partial<EnemyStatBlock>) {
  const f = fight({ z1: { gx: 3, gy: 5 } });
  const p = f.z.z1!;
  p.creature = Creature.from({ ...p.creature!.toStatBlock(), isBoss: true, role: 'Boss', ...extra });
  return { ...f, boss: p.creature! };
}

describe('Setbacks', () => {
  beforeAll(async () => { await bootFixture('setback'); });
  afterAll(shutdownFixture);

  check('CR picks how many, HP splits evenly', async () => {
    assert.deepStrictEqual([setbackCount(1), setbackCount(4), setbackCount(5), setbackCount(10), setbackCount(11)], [1, 1, 2, 2, 3]);
    assert.deepStrictEqual(setbackThresholds(1), [0.5]);
    assert.deepStrictEqual(setbackThresholds(3), [0.75, 0.5, 0.25]);
  });

  check('a CR 3 boss turns once, at half HP: the mist then hurts a PC at the start of their turn', async () => {
    const f = bossFight({ cr: 3, setbacks: [mist, rage] });
    await applyDamageToCreature(SLUG, 'z1', 49);
    assert.strictEqual(f.boss.setbacksFired, 0, 'not yet at half');
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy('z1', 'setbackHazard'));
    await applyDamageToCreature(SLUG, 'z1', 1);
    assert.strictEqual(f.boss.setbacksFired, 1);
    await withDice(0.01, () => beginTurn(idOf('Aria'), 2, true));
    assert.ok(f.aria.currentHp < 40, 'failed the CON save in the mist');
    await applyDamageToCreature(SLUG, 'z1', 40);
    assert.strictEqual(f.boss.setbacksFired, 1, 'a CR 3 boss gets only one — the second never fires');
    assert.strictEqual(f.boss.multiattack, 1);
    f.teardown();
  });

  check('a CR 12 boss: one big hit through two thresholds fires both, in order', async () => {
    const f = bossFight({ cr: 12, setbacks: [rage, host, mist] });
    await applyDamageToCreature(SLUG, 'z1', 55); // 100 → 45: past 75% and 50%
    assert.strictEqual(f.boss.setbacksFired, 2);
    assert.strictEqual(f.boss.multiattack, 2, 'enraged');
    assert.strictEqual(f.enc.enemies.length, 3, 'two reinforcements joined');
    f.teardown();
  });

  check('every setback moves it to its next moveset: blended tactics, new actions, and it hits harder', async () => {
    const blood = { id: 'p1', kind: 'aoe' as const, name: 'Blood Bolt', range: 60, radius: 5, damage: '3d8' };
    const f = bossFight({ cr: 3, setbacks: [rage], movesets: [{ roles: ['Artillery', 'Brute'], actions: [blood] }] });
    const boss = f.boss;
    const before = boss.attacks[0]!;
    await applyDamageToCreature(SLUG, 'z1', 60);
    assert.strictEqual(boss.phase, 1);
    assert.ok(boss.tactics.some(m => m.id.startsWith('art-')) && boss.tactics.some(m => m.id.startsWith('bru-')), 'Artillery and Brute tactics, blended');
    assert.deepStrictEqual(boss.actions.map(a => a.name), ['Blood Bolt']);
    assert.deepStrictEqual([boss.attacks[0]!.bonus, boss.attacks[0]!.damage], [before.bonus + 1, '1d4+2'], '+1 to hit, +2 damage');
    f.teardown();
  });

  check('the fight turning breaks its focus: a readied battlefield action is stopped', async () => {
    const piece = { name: 'Quake', telegraph: 'It lifts a foot high.', shape: 'emanation' as const, sizeFt: 10, damage: '2d6', damageType: 'Bludgeoning', save: 'str' as const, dc: 12, halfOnSave: true };
    const f = bossFight({ cr: 3, setbacks: [rage], battlefieldActions: [piece] });
    f.boss.battlefield.pending = { name: 'Quake', cells: [], aim: { originGx: 3, originGy: 5, aimGx: 3, aimGy: 5 } };
    await applyDamageToCreature(SLUG, 'z1', 50);
    assert.strictEqual(f.boss.setbacksFired, 1);
    assert.strictEqual(f.boss.battlefield.pending, undefined, 'its readied Quake is lost to the turn');
    f.teardown();
  });

  check('no setbacks, nothing happens; a dead boss never turns', async () => {
    const plain = bossFight({ cr: 3 });
    await applyDamageToCreature(SLUG, 'z1', 60);
    assert.strictEqual(plain.boss.setbacksFired, 0);
    plain.teardown();
    const f = bossFight({ cr: 3, setbacks: [rage] });
    await applyDamageToCreature(SLUG, 'z1', 200);
    assert.strictEqual(f.boss.setbacksFired, 0);
    f.teardown();
  });
});
