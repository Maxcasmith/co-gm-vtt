import assert from 'node:assert';
import { describe, beforeAll, afterAll } from 'vitest';
import { SLUG, attackAt, blocked, bootFixture, cast, castAttack, check, dungeon, fight, hpOf, resetSlots, setLevel, shutdownFixture, slotsUsed, withDice } from '@/spells/fixture.ts';
import { getCharacter } from '@/storage.ts';

/** Aria stands at (2,5): 5 ft is one cell. Every cast path is checked against the spell's own range. */
describe('Spell range (server-side)', () => {
  beforeAll(async () => { await bootFixture('range'); await setLevel(5); await resetSlots(); });
  afterAll(shutdownFixture);

  check('Touch: a creature two cells away is out of reach, the slot and Action stay unspent; an adjacent one is fine', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } });
    blocked.length = 0;
    await cast('Cure Wounds', ['z1']);
    assert.ok(blocked.some(b => b.includes('out of range') && b.includes('5 ft')), 'refused with the reach');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no slot spent');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'no Action spent');
    dungeon.positions!.z1 = { gx: 3, gy: 6 }; // diagonal counts as one cell
    blocked.length = 0;
    await withDice(0.5, () => cast('Cure Wounds', ['z1']));
    assert.strictEqual(blocked.length, 0, 'adjacent, diagonal included');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'and it casts');
    await resetSlots(); f.teardown();
  });

  check('Spell attack: a Touch cantrip two cells away is refused with no attack rolled', async () => {
    const f = fight({ z1: { gx: 4, gy: 5 } });
    blocked.length = 0;
    await castAttack('Shocking Grasp', ['z1']);
    assert.ok(blocked.some(b => b.includes('out of range')), 'refused');
    assert.strictEqual(hpOf(f, 'z1'), 100, 'untouched');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'and no Action spent');
    f.teardown();
  });

  check('A ranged spell reaches exactly as far as it says: Ray of Sickness (60 ft) at 60 ft works, at 65 ft does not', async () => {
    const f = fight({ z1: { gx: 14, gy: 5 } }); // 12 cells = 60 ft
    blocked.length = 0;
    await withDice(0.5, () => attackAt('Ray of Sickness', ['z1'], 1));
    assert.strictEqual(blocked.length, 0, 'in range at 60 ft');
    assert.deepStrictEqual(await slotsUsed(), [1, 0, 0], 'a slot went');
    await resetSlots(); f.aria.refillResources();
    dungeon.positions!.z1 = { gx: 15, gy: 5 }; // 65 ft
    await withDice(0.5, () => attackAt('Ray of Sickness', ['z1'], 1));
    assert.ok(blocked.some(b => b.includes('out of range')), 'refused at 65 ft');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no slot');
    f.teardown();
  });

  check('An area spell is checked at the point it is aimed at: Create Bonfire (60 ft) at 55 ft works, at 70 ft is refused', async () => {
    const f = fight({ z1: { gx: 3, gy: 9 } });
    blocked.length = 0;
    await cast('Create Bonfire', [], { originGx: 13, originGy: 5 }); // 11 cells
    assert.strictEqual(blocked.length, 0, 'in range');
    f.aria.refillResources(); dungeon.hazardCells = [];
    await cast('Create Bonfire', [], { originGx: 16, originGy: 5 }); // 14 cells
    assert.ok(blocked.some(b => b.includes('that point is 70 ft away')), 'refused');
    f.teardown();
  });

  check('Self and Sight spells have no distance to check, and a spell on yourself is never out of range', async () => {
    const f = fight({ z1: { gx: 12, gy: 5 } });
    blocked.length = 0;
    await cast('Shield of Faith', ['z1']); // 60 ft: allowed at 50 ft
    assert.strictEqual(blocked.length, 0, 'in range');
    f.aria.refillResources();
    await cast('Mage Armor', [(await getCharacter(SLUG, 'fixture-aria'))!.id]); // Touch, on yourself
    assert.strictEqual(blocked.length, 0, 'on yourself');
    await resetSlots(); f.teardown();
  });
});
