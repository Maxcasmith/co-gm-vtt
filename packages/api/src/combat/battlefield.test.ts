// Battlefield actions end to end on the spell fixture's real server: readied at the end of the boss's turn over fixed
// cells, landing at the start of its next on whoever is still in them, cooldowns, cycling, and every way to stop one.
//   LLM_STUB=1 npx vitest run src/combat/battlefield.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { BattlefieldAction, EnemyStatBlock } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Creature } from '@/domain/creature.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { BATTLEFIELD_CELLS, battlefieldCooldown, endBossTurn, startBossTurn, cancelBattlefieldAction } from '@/combat/battlefield.ts';
import type { TacticalContext } from '@/combat/ai/types.ts';
import { SLUG, bootFixture, check, dungeon, fight, idOf, shutdownFixture, sleep, vfxCasts, withDice } from '@/spells/fixture.ts';
import { frightenedModeSources } from '@/combat/runtime/fear.ts';

const breath: BattlefieldAction = { name: 'Ashen Breath', telegraph: 'Its throat glows.', shape: 'cone', sizeFt: 30, damage: '6d6', damageType: 'Fire', save: 'dex', dc: 15, halfOnSave: true };
const stomp: BattlefieldAction = { name: 'Quake', telegraph: 'It lifts a foot high.', shape: 'emanation', sizeFt: 10, damage: '2d6', damageType: 'Bludgeoning', save: 'str', dc: 12, halfOnSave: true, condition: 'Prone' };

/** Fixture fight with z1 turned into a boss carrying `extra`. */
function bossFight(at: { gx: number; gy: number }, extra: Partial<EnemyStatBlock>, withAlly = false) {
  const f = fight({ z1: at }, withAlly);
  const p = f.z.z1!;
  p.creature = Creature.from({ ...p.creature!.toStatBlock(), isBoss: true, role: 'Boss', ...extra });
  const ctx: TacticalContext = { cid: SLUG, actor: p, positions: dungeon.positions!, allParticipants: f.enc.turnOrder, round: 1 };
  return { ...f, boss: p, creature: p.creature!, ctx };
}
const warningCells = () => (dungeon.hazardCells ?? []).filter(h => h.spell?.name === BATTLEFIELD_CELLS);
const heal = () => updateCharacter(SLUG, idOf('Aria'), c => ({ ...c, currentHp: 40, conditions: [] }));

describe('Battlefield actions', () => {
  beforeAll(async () => { await bootFixture('battlefield'); });
  afterAll(shutdownFixture);

  check('cooldown grows with damage and area, longer when no save halves it', async () => {
    assert.strictEqual(battlefieldCooldown({ ...stomp, damage: '2d6', sizeFt: 10 }), 0);
    assert.ok(battlefieldCooldown({ ...breath, damage: '12d6', sizeFt: 60, halfOnSave: false }) > battlefieldCooldown({ ...breath, damage: '12d6', sizeFt: 60 }));
    assert.ok(battlefieldCooldown({ ...breath, damage: '12d6' }) > battlefieldCooldown(breath));
  });

  check('readied over fixed cells that catch Aria; lands on her at its next turn start; cooldown then counts down', async () => {
    await heal();
    const f = bossFight({ gx: 5, gy: 5 }, { battlefieldActions: [breath] });
    await endBossTurn(SLUG, f.boss, f.creature, f.ctx);
    assert.strictEqual(f.creature.battlefield.pending?.name, 'Ashen Breath');
    assert.ok(warningCells().some(c => c.gx === 2 && c.gy === 5), 'the cone is aimed through Aria');
    await withDice(0.01, () => startBossTurn(SLUG, f.boss, f.creature)); // Aria's save rolls a 1
    assert.ok(f.aria.currentHp < 40, `still in the cone: burned (${f.aria.currentHp})`);
    assert.strictEqual(warningCells().length, 0, 'the marked cells are cleared once it lands');
    const cd = battlefieldCooldown(breath);
    assert.strictEqual(f.creature.battlefield.cooldown, cd);
    for (let i = 0; i < cd; i++) { await endBossTurn(SLUG, f.boss, f.creature, f.ctx); assert.strictEqual(f.creature.battlefield.pending, undefined, `quiet turn ${i + 1}`); }
    await endBossTurn(SLUG, f.boss, f.creature, f.ctx);
    assert.strictEqual(f.creature.battlefield.pending?.name, 'Ashen Breath', 'readied again once the cooldown has run out');
    f.teardown();
  });

  check('it lands with the spell visuals, and its Frightened has the boss as its source: Disadvantage while Aria can see it', async () => {
    await heal();
    const f = bossFight({ gx: 5, gy: 5 }, { battlefieldActions: [{ ...breath, condition: 'Frightened' }] });
    vfxCasts.length = 0;
    await endBossTurn(SLUG, f.boss, f.creature, f.ctx);
    await withDice(0.01, () => startBossTurn(SLUG, f.boss, f.creature));
    await sleep(300);
    assert.deepStrictEqual(vfxCasts.map(v => [v.shape, v.element, v.casterId, v.targetIds]), [['cone', 'fire', 'z1', [idOf('Aria')]]]);
    assert.deepStrictEqual(frightenedModeSources(SLUG, idOf('Aria')).map(s => s.sign), [-1], 'frightened of the boss she can see');
    f.teardown();
  });

  check('stepping out of the marked cells avoids it', async () => {
    await heal();
    const f = bossFight({ gx: 5, gy: 5 }, { battlefieldActions: [breath] });
    await endBossTurn(SLUG, f.boss, f.creature, f.ctx);
    const safe = { gx: 2, gy: 9 };
    assert.ok(!warningCells().some(c => c.gx === safe.gx && c.gy === safe.gy));
    dungeon.positions!.Aria = safe;
    await withDice(0.01, () => startBossTurn(SLUG, f.boss, f.creature));
    assert.strictEqual(f.aria.currentHp, 40);
    f.teardown();
  });

  check('a Stunned boss loses it: cancelled, cooldown started, cells cleared', async () => {
    await heal();
    const f = bossFight({ gx: 5, gy: 5 }, { battlefieldActions: [breath] });
    await endBossTurn(SLUG, f.boss, f.creature, f.ctx);
    await applyCondition(SLUG, 'z1', 'Stunned', undefined);
    await withDice(0.01, () => startBossTurn(SLUG, f.boss, f.creature));
    assert.strictEqual(f.aria.currentHp, 40);
    assert.strictEqual(f.creature.battlefield.pending, undefined);
    assert.strictEqual(f.creature.battlefield.cooldown, battlefieldCooldown(breath));
    assert.strictEqual(warningCells().length, 0);
    f.teardown();
  });

  check('breaking the part that holds it stops it, and it is never readied again', async () => {
    await heal();
    const f = bossFight({ gx: 5, gy: 5 }, { battlefieldActions: [breath, stomp], parts: [{ name: 'head', kind: 'head', holds: ['Ashen Breath'] }] });
    f.creature.battlefield.cycled.add('Quake'); // the breath comes up next
    await endBossTurn(SLUG, f.boss, f.creature, f.ctx);
    assert.strictEqual(f.creature.battlefield.pending?.name, 'Ashen Breath');
    f.creature.parts.find(p => p.name === 'head')!.hp = 1;
    await applyDamageToCreature(SLUG, 'z1', 5, { part: 'head' });
    assert.strictEqual(f.creature.battlefield.pending, undefined, 'stopped');
    f.creature.battlefield.cooldown = 0;
    for (let i = 0; i < 4; i++) {
      await endBossTurn(SLUG, f.boss, f.creature, f.ctx);
      assert.notStrictEqual((f.creature.battlefield as { pending?: { name: string } }).pending?.name, 'Ashen Breath');
      await cancelBattlefieldAction(SLUG, f.creature, 'test');
      f.creature.battlefield.cooldown = 0;
    }
    f.teardown();
  });

  check('every action goes once before any repeats; a condition lands on a failed save', async () => {
    await heal();
    const f = bossFight({ gx: 3, gy: 5 }, { battlefieldActions: [breath, stomp] });
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      await endBossTurn(SLUG, f.boss, f.creature, f.ctx);
      seen.push(f.creature.battlefield.pending!.name);
      await withDice(0.01, () => startBossTurn(SLUG, f.boss, f.creature));
      f.creature.battlefield.cooldown = 0;
    }
    assert.deepStrictEqual([seen.slice(0, 2).sort(), seen.slice(2).sort()], [['Ashen Breath', 'Quake'], ['Ashen Breath', 'Quake']]);
    assert.ok((await getCharacter(SLUG, idOf('Aria')))!.conditions?.some(c => c.name === 'Prone'), 'Quake knocked Aria prone');
    f.teardown();
  });

  check('it moves into position first: a 10 ft burst that reaches nobody where it stands catches both after the move', async () => {
    await heal();
    const f = bossFight({ gx: 9, gy: 5 }, { battlefieldActions: [{ ...stomp, moveFt: 30 }] }, true);
    await endBossTurn(SLUG, f.boss, f.creature, f.ctx);
    assert.notDeepStrictEqual(dungeon.positions!.z1, { gx: 9, gy: 5 }, 'moved');
    const marked = warningCells();
    for (const who of ['Aria', 'Bex']) {
      const at = dungeon.positions![who]!;
      assert.ok(marked.some(c => c.gx === at.gx && c.gy === at.gy), `${who} is inside the burst`);
    }
    assert.strictEqual(f.boss.disengaging, false, 'the free move does not leave it Disengaged');
    f.teardown();
  });

  check('nothing readied without a battlefield action, and a dead boss takes its marked cells with it', async () => {
    const plain = bossFight({ gx: 5, gy: 5 }, {});
    await endBossTurn(SLUG, plain.boss, plain.creature, plain.ctx);
    assert.strictEqual(plain.creature.battlefield.pending, undefined);
    plain.teardown();
    const f = bossFight({ gx: 5, gy: 5 }, { battlefieldActions: [breath] });
    await endBossTurn(SLUG, f.boss, f.creature, f.ctx);
    assert.ok(warningCells().length > 0);
    await applyDamageToCreature(SLUG, 'z1', 1000);
    assert.strictEqual(warningCells().length, 0);
    f.teardown();
  });
});
