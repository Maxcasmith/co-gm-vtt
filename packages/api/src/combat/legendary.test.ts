// Legendary actions, legendary resistance and lair actions (combat/legendary.ts) on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/legendary.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { BattlefieldAction, EnemyStatBlock } from 'shared';
import { getStateEngine } from '@/state.ts';
import { Creature } from '@/domain/creature.ts';
import { refreshLegendary, registerLegendary } from '@/combat/legendary.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { SLUG, bootFixture, check, fight, idOf, shutdownFixture, withDice } from '@/spells/fixture.ts';

function bossFight(extra: Partial<EnemyStatBlock>) {
  const f = fight({ z1: { gx: 3, gy: 5 } }); // beside Aria (2,5)
  const p = f.z.z1!;
  p.creature = Creature.from({ ...p.creature!.toStatBlock(), isBoss: true, role: 'Boss', ...extra });
  registerLegendary(SLUG, p);
  return { ...f, boss: p.creature!, p };
}
const turnEnds = (name: string) => getStateEngine(SLUG).trigger('afterTurn', { participantId: idOf(name), participantName: name, isPlayer: true, round: 1 });

describe('Legendary', () => {
  beforeAll(async () => { await bootFixture('legendary'); });
  afterAll(shutdownFixture);

  check('after a hero\'s turn it strikes, once between its turns; its points come back on its own', async () => {
    const f = bossFight({ legendaryActions: 2 });
    const hp = f.aria.currentHp;
    await withDice(0.999, () => turnEnds('Aria'));
    assert.ok(f.aria.currentHp < hp, 'its strike after Aria\'s turn hit her');
    assert.deepStrictEqual([f.boss.legendary.left, [...f.boss.legendary.used]], [1, ['strike']]);
    const after = f.aria.currentHp;
    await withDice(0.999, () => turnEnds('Aria'));
    assert.strictEqual(f.aria.currentHp, after, 'no second strike before its turn — and beside her already, no move: the point is kept');
    assert.strictEqual(f.boss.legendary.left, 1);
    refreshLegendary(f.boss);
    assert.deepStrictEqual([f.boss.legendary.left, f.boss.legendary.used.size], [2, 0], 'its own turn: both points, every option, back');
    f.teardown();
  });

  check('legendary resistance: a save that would lay a condition is shrugged off; plain damage never spends one', async () => {
    const f = bossFight({ legendaryResistance: 1 });
    const plain = await withDice(0, () => rollSavingThrow(SLUG, 'z1', 'dex', 30));
    assert.deepStrictEqual([plain.saved, f.boss.legendary.resists], [false, 1], 'a damage save is failed, its resistance kept');
    const held = await withDice(0, () => rollSavingThrow(SLUG, 'z1', 'wis', 30, ['Frightened']));
    assert.deepStrictEqual([held.saved, f.boss.legendary.resists], [true, 0], 'Frightened shrugged off, its one resistance spent');
    const again = await withDice(0, () => rollSavingThrow(SLUG, 'z1', 'wis', 30, ['Frightened']));
    assert.strictEqual(again.saved, false, 'none left');
    f.teardown();
  });

  check('lair action: at the top of the round its room lands on whoever is in it', async () => {
    const quake: BattlefieldAction = { name: 'Falling Masonry', telegraph: 'Stones shake loose from the vault.', shape: 'sphere', sizeFt: 10, damage: '2d6', damageType: 'Bludgeoning', save: 'dex', dc: 30, halfOnSave: true };
    const f = bossFight({ lairActions: [quake] });
    const hp = f.aria.currentHp;
    await withDice(0.5, () => getStateEngine(SLUG).trigger('beforeRound', { round: 2 }));
    assert.ok(f.aria.currentHp < hp, 'the masonry came down on Aria');
    assert.strictEqual(f.boss.legendary.lair, 1, 'the next round has the next lair action');
    f.teardown();
  });
});
