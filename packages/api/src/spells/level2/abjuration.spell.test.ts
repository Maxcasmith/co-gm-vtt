import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { advanceClock } from '@/effects.ts';
import { applyDamageToPlayer } from '@/combat/runtime/damage.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { endBondsApart } from '@/combat/runtime/bond.ts';
import { openWithCarriedKey, resolveLockpickAttempt, toggleDoor } from '@/dungeon/runtime.ts';
import { obstacleBase } from '@/dungeon/obstacle.ts';
import { walkParticipant } from '@/combat/runtime/movement.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { getStateEngine } from '@/state.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { rollSavingThrow, rollSkillCheck } from '@/combat/runtime/rolls.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { applyLongRest } from '@/rest.ts';
import { castAt, chats, SLUG, blocked, bootFixture, cast, check, clearWall, concentrationOf, conditionsOf, dungeon, hasCondition, withWall, entityOf, fight, idOf, resetSlots, setLevel, shutdownFixture, slotsUsed, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria'), BEX = idOf('Bex');
/** A shut door beside Aria (2,5) and Bex (2,6), or `at` elsewhere; replaces any earlier one with the same id. */
const door = (id: string, at = { x: 3, y: 5 }, extra: Record<string, unknown> = {}) => {
  dungeon.entities = dungeon.entities.filter(e => e.id !== id);
  dungeon.entities.push({ id, type: 'door', name: 'Door', ...at, width: 1, height: 1, discovered: true, doorState: 'closed', ...extra } as never);
  return entityOf(id)!;
};
const chest = (id: string) => {
  dungeon.entities = dungeon.entities.filter(e => e.id !== id);
  dungeon.entities.push({ id, type: 'loot', name: 'Iron Chest', x: 3, y: 6, width: 1, height: 1, discovered: true, contents: ['a ruby'] } as never);
  return entityOf(id)!;
};
/** Bex carries the key to `lockId`. */
const bexHoldsKey = (lockId: string) => updateCharacter(SLUG, BEX, c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => i.id !== 'key'), { id: 'key', name: 'Iron Key', quantity: 1, keyFor: lockId } as never] }));
const sheet = async (id: string) => (await getCharacter(SLUG, id))!;
/** Both heroes back to 40/40 with no boost on them and every slot back. */
const fresh = async () => {
  for (const id of [ARIA, BEX]) await updateCharacter(SLUG, id, c => ({ ...c, maxHp: 40, currentHp: 40, hpBoosts: [], conditions: [] }));
  await resetSlots();
  dungeon.positions = { Aria: { gx: 2, gy: 5 }, Bex: { gx: 2, gy: 6 } };
};

describe('Level 2 abjuration', () => {
  beforeAll(async () => {
    await bootFixture('level2-abjuration');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Aid: each target\'s Hit Point maximum and current Hit Points go up by 5 (not temporary HP), for one 2nd-level slot', async () => {
    await fresh();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    await cast('Aid', [ARIA, BEX]);
    for (const p of [f.aria, f.bex!]) {
      assert.strictEqual(p.maxHp, 45, `${p.name}'s maximum in the fight`);
      assert.strictEqual(p.currentHp, 45, `${p.name}'s current HP in the fight`);
      assert.strictEqual(p.tempHp ?? 0, 0, 'Aid is not temporary Hit Points');
    }
    const bex = await sheet(BEX);
    assert.strictEqual(bex.maxHp, 45, 'the sheet\'s maximum is raised too');
    assert.strictEqual(bex.currentHp, 45);
    assert.deepStrictEqual(bex.hpBoosts!.map(b => [b.source, b.amount, b.casterId]), [['Aid', 5, ARIA]]);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'one 2nd-level slot spent');
    f.teardown();
  });

  check('Aid: a 3rd-level slot gives +10; an allied creature gets it too; a fourth target is ignored', async () => {
    await fresh();
    const f = fight({ a1: { gx: 3, gy: 5 }, a2: { gx: 4, gy: 5 }, z1: { gx: 9, gy: 5 } }, true, {}, { allies: ['a1', 'a2'] }); startRound(f);
    await cast('Aid', [ARIA, BEX, 'a1', 'a2'], { slotLevel: 3 });
    assert.strictEqual(f.aria.maxHp, 50);
    assert.strictEqual(f.bex!.currentHp, 50);
    assert.strictEqual(f.z.a1!.creature!.hp, 110, 'a creature ally\'s maximum: 100 + 10');
    assert.strictEqual(f.z.a1!.creature!.currentHp, 110);
    assert.strictEqual(f.z.a2!.creature!.hp, 100, 'up to three creatures: the fourth gets nothing');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    f.teardown();
  });

  check('Aid: cast again on the same creature it does not stack — the newer casting replaces the older', async () => {
    await fresh();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    await cast('Aid', [BEX]);
    startRound(f, 2);
    await cast('Aid', [BEX]);
    assert.strictEqual(f.bex!.maxHp, 45, 'still +5, not +10');
    assert.strictEqual((await sheet(BEX)).hpBoosts!.length, 1);
    f.teardown();
  });

  check('Aid: a dying ally at 0 HP comes back up to 5', async () => {
    await fresh();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    await applyDamageToPlayer(SLUG, f.bex!, 40, { charId: BEX, sourceName: 'test' });
    assert.strictEqual(f.bex!.currentHp, 0);
    await cast('Aid', [BEX]);
    assert.strictEqual(f.bex!.currentHp, 5);
    assert.ok(!f.bex!.isDown(), 'no longer down');
    f.teardown();
  });

  check('Aid: out of range (40 ft) is refused and nothing is spent', async () => {
    await fresh();
    const f = fight({ a1: { gx: 10, gy: 5 }, z1: { gx: 12, gy: 5 } }, false, {}, { allies: ['a1'] }); startRound(f);
    blocked.length = 0;
    await cast('Aid', ['a1']);
    assert.strictEqual(f.z.a1!.creature!.hp, 100);
    assert.ok(blocked.length > 0, 'the server says why');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.teardown();
  });

  check('Aid: cast out of a fight it lands on the sheet, and after 8 hours the maximum drops back; current HP above it drops to it', async () => {
    await fresh();
    await cast('Aid', [ARIA, BEX]);
    assert.strictEqual((await sheet(ARIA)).maxHp, 45);
    assert.strictEqual((await sheet(BEX)).currentHp, 45);
    await updateCharacter(SLUG, ARIA, c => ({ ...c, currentHp: 30 })); // Aria was hurt since; Bex wasn't
    await advanceClock(SLUG, 8 * 3600 - 60);
    assert.strictEqual((await sheet(BEX)).maxHp, 45, 'still on a minute before the 8 hours are up');
    await advanceClock(SLUG, 120);
    const aria = await sheet(ARIA), bex = await sheet(BEX);
    assert.strictEqual(aria.maxHp, 40); assert.strictEqual(aria.currentHp, 30, 'hurt below the old maximum: untouched');
    assert.strictEqual(bex.maxHp, 40); assert.strictEqual(bex.currentHp, 40, 'above the maximum: drops to it');
    assert.deepStrictEqual(bex.hpBoosts ?? [], []);
  });

  check('Arcane Lock: one click on the door — it locks, and the whole party may pass; the caster and the designated open and close it freely, and shut again it is still locked', async () => {
    await fresh();
    const d = door('door-al1');
    await cast('Arcane Lock', ['door-al1']);
    assert.strictEqual(d.doorState, 'locked');
    assert.deepStrictEqual(d.arcaneLock?.allowed.sort(), ['Aria', 'Bex']);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    assert.strictEqual(await toggleDoor(SLUG, 'door-al1', 'Bex'), null, 'a designated creature opens it');
    assert.strictEqual(d.doorState, 'open');
    assert.strictEqual(await toggleDoor(SLUG, 'door-al1', 'Bex'), null);
    assert.strictEqual(d.doorState, 'locked', 'shut again, the lock holds');
    assert.strictEqual(await toggleDoor(SLUG, 'door-al1', 'Aria'), null, 'the caster opens it too');
    assert.strictEqual(d.doorState, 'open');
  });

  check('Arcane Lock: nothing nonmagical opens it for anyone else — not its key, not a lockpick, not force', async () => {
    await fresh();
    const d = door('door-al2', { x: 3, y: 5 }, { doorState: 'locked', requiresKeyId: 'key-loot', lockpickDC: 5 });
    await cast('Arcane Lock', ['door-al2', ARIA]); // party members picked with the door: only they are designated
    assert.deepStrictEqual(d.arcaneLock?.allowed, ['Aria']);
    await bexHoldsKey('key-loot');
    assert.ok(await toggleDoor(SLUG, 'door-al2', 'Bex'), 'refused, with a reason');
    assert.strictEqual(d.doorState, 'locked', 'the key does not turn');
    assert.ok((await sheet(BEX)).inventory!.some(i => i.id === 'key'), 'and is not used up');
    await withDice(0.999, () => resolveLockpickAttempt(SLUG, BEX, 'Bex'));
    assert.strictEqual(d.doorState, 'locked', "a natural 20 on Thieves' Tools does not pick it");
    assert.strictEqual(obstacleBase(d), undefined, 'it is not an obstacle that can be forced');
  });

  check('Arcane Lock: a container — the designated take from it without unlocking it, anyone else is shut out even with its key', async () => {
    await fresh();
    const c = chest('chest-al');
    await cast('Arcane Lock', ['chest-al', ARIA]);
    assert.strictEqual(c.locked, true);
    await bexHoldsKey('chest-al');
    assert.strictEqual(await openWithCarriedKey(SLUG, dungeon, c, 'Bex'), false, 'Bex is not designated: her key does nothing');
    assert.strictEqual(await openWithCarriedKey(SLUG, dungeon, c, 'Aria'), true, 'the caster reaches in');
    assert.strictEqual(c.locked, true, 'and it stays locked');
  });

  check('Arcane Lock: refused, nothing spent — an open door, a door out of reach, or no door at all', async () => {
    await fresh();
    door('door-open', { x: 3, y: 5 }, { doorState: 'open' });
    door('door-far', { x: 8, y: 5 });
    for (const target of [['door-open'], ['door-far'], [BEX]]) {
      blocked.length = 0;
      await cast('Arcane Lock', target);
      assert.ok(blocked.length > 0, `refused for ${target}`);
    }
    assert.strictEqual(entityOf('door-open')!.doorState, 'open');
    assert.strictEqual(entityOf('door-far')!.arcaneLock, undefined);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
  });

  check('Arcane Lock: cast in a fight it locks the door the same way', async () => {
    await fresh();
    const d = door('door-al3');
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    await cast('Arcane Lock', ['door-al3']);
    assert.strictEqual(d.doorState, 'locked');
    assert.ok(d.arcaneLock);
    assert.ok(!f.aria.hasResource('action'), 'it cost her Action');
    f.teardown();
  });

  check('Arcane Lock: a creature that would open a shut door on its way is stopped by a locked one', async () => {
    await fresh();
    const wall: [number, number][] = [[5, 0], [5, 1], [5, 2], [5, 3], [5, 4], [5, 6], [5, 7], [5, 8], [5, 9]];
    withWall(wall);
    try {
      const d = door('door-al4', { x: 5, y: 5 });
      const f = fight({ z9: { gx: 8, gy: 5 } }); startRound(f);
      dungeon.positions!.Aria = { gx: 4, gy: 5 }; // beside the door, on the near side
      await cast('Arcane Lock', ['door-al4']);
      assert.ok(d.arcaneLock);
      const end = await walkParticipant(SLUG, f.z.z9!, { gx: 8, gy: 5 }, 'approach', { gx: 4, gy: 5 }, 30, 5, []);
      assert.ok(end.gx > 5, `the zombie stays on its side of the door (ended at ${end.gx},${end.gy})`);
      assert.strictEqual(d.doorState, 'locked');
      f.teardown();
      dungeon.entities = dungeon.entities.filter(e => e.id !== 'door-al4');
      // The same walk at a plain shut door: it opens it and comes through.
      const plain = door('door-plain', { x: 5, y: 5 });
      const g = fight({ z8: { gx: 8, gy: 5 } }); startRound(g);
      dungeon.positions!.Aria = { gx: 4, gy: 5 };
      const end2 = await walkParticipant(SLUG, g.z.z8!, { gx: 8, gy: 5 }, 'approach', { gx: 4, gy: 5 }, 30, 5, []);
      assert.strictEqual(plain.doorState, 'open');
      assert.ok(end2.gx <= 5, 'a plain door is no bar');
      g.teardown();
    } finally {
      clearWall(wall);
      dungeon.entities = dungeon.entities.filter(e => e.id !== 'door-plain' && e.id !== 'door-al4');
    }
  });

  check('Lesser Restoration: ends Poisoned on an ally, for a Bonus Action and a 2nd-level slot', async () => {
    await fresh();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    await applyCondition(SLUG, BEX, 'Poisoned', 'z1');
    assert.ok(await hasCondition(BEX, 'Poisoned'));
    await cast('Lesser Restoration', [BEX]);
    assert.ok(!(await hasCondition(BEX, 'Poisoned')));
    assert.ok(!f.aria.hasResource('bonusAction'), 'its Bonus Action is spent');
    assert.ok(f.aria.hasResource('action'), 'not its Action');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    f.teardown();
  });

  check('Lesser Restoration: ends ONE condition — the one picked; with no pick, the first of Blinded, Deafened, Paralyzed, Poisoned it has', async () => {
    await fresh();
    const f = fight({ a1: { gx: 3, gy: 5 }, z1: { gx: 9, gy: 5 } }, true, {}, { allies: ['a1'] }); startRound(f);
    for (const c of ['Blinded', 'Poisoned'] as const) await applyCondition(SLUG, 'a1', c, 'z1');
    await cast('Lesser Restoration', ['a1'], { chosenMode: 'Poisoned' });
    assert.deepStrictEqual(conditionsOf(f, 'a1').filter(c => c === 'Blinded' || c === 'Poisoned'), ['Blinded'], 'the picked one only');
    await applyCondition(SLUG, 'a1', 'Poisoned', 'z1');
    startRound(f, 2);
    await cast('Lesser Restoration', ['a1']);
    assert.deepStrictEqual(conditionsOf(f, 'a1').filter(c => c === 'Blinded' || c === 'Poisoned'), ['Poisoned'], 'no pick: Blinded comes first in the list');
    f.teardown();
  });

  check("Lesser Restoration: a condition a spell holds ends with that spell's hold — no save left to roll, nothing to put it back", async () => {
    await fresh();
    const f = fight({ a1: { gx: 3, gy: 5 }, z1: { gx: 9, gy: 5 } }, false, {}, { allies: ['a1'] }); startRound(f);
    await registerSpellHooks(getStateEngine(SLUG), [{ type: 'recurringDamage', conditionName: 'Paralyzed', saveToEnd: { ability: 'wis' }, recurringStage: 'afterTurn', duration: { until: 'rounds', rounds: 10 } } as never], 'Test Hold', { ownerId: 'a1', casterId: 'z1', casterLevel: 5, slotLevel: 2, currentRound: 1, currentWorldTimeSecs: 0, dc: 30 } as never);
    await applyCondition(SLUG, 'a1', 'Paralyzed', 'z1');
    assert.ok(getStateEngine(SLUG).hasHookFromSource('a1', 'Test Hold'));
    await cast('Lesser Restoration', ['a1']);
    assert.ok(!conditionsOf(f, 'a1').includes('Paralyzed'));
    assert.ok(!getStateEngine(SLUG).getHooksOwnedBy('a1', 'recurringDamage').length, 'the hold is gone');
    f.teardown();
  });

  check('Lesser Restoration: refused, nothing spent — nothing it can cure (Frightened is not on its list), or out of reach', async () => {
    await fresh();
    const f = fight({ a1: { gx: 3, gy: 5 }, a2: { gx: 6, gy: 5 }, z1: { gx: 9, gy: 5 } }, false, {}, { allies: ['a1', 'a2'] }); startRound(f);
    await applyCondition(SLUG, 'a1', 'Frightened', 'z1');
    await applyCondition(SLUG, 'a2', 'Poisoned', 'z1');
    blocked.length = 0;
    await cast('Lesser Restoration', ['a1']);
    await cast('Lesser Restoration', ['a2']);
    assert.strictEqual(blocked.length, 2, blocked.join(' | '));
    assert.ok(conditionsOf(f, 'a1').includes('Frightened'));
    assert.ok(conditionsOf(f, 'a2').includes('Poisoned'), 'a touch spell 20 ft away reaches nothing');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    assert.ok(f.aria.hasResource('bonusAction'));
    f.teardown();
  });

  check('Lesser Restoration: out of a fight it cures the sheet', async () => {
    await fresh();
    await updateCharacter(SLUG, BEX, c => ({ ...c, conditions: [{ name: 'Deafened' } as never] }));
    await cast('Lesser Restoration', [BEX]);
    assert.ok(!(await hasCondition(BEX, 'Deafened')));
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
  });

  /** The aura's line on a Stealth (or other) check `id` rolls now, or undefined. */
  const pwt = async (id: string, skill = 'Stealth') => (await withDice(0.5, () => rollSkillCheck(SLUG, id, skill, 15))).breakdown?.modifiers.find(m => m.label === 'Pass without Trace')?.value;

  check('Pass without Trace: +10 to Stealth checks for the caster and allies within 30 ft, while she concentrates; one 2nd-level slot', async () => {
    await fresh();
    const f = fight({ a1: { gx: 8, gy: 5 }, z1: { gx: 4, gy: 5 } }, true, {}, { allies: ['a1'] }); startRound(f);
    await cast('Pass without Trace', [ARIA]);
    assert.strictEqual((await concentrationOf())?.spellName, 'Pass without Trace');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    assert.strictEqual(await pwt(ARIA), 10, 'the caster');
    assert.strictEqual(await pwt(BEX), 10, 'an ally 5 ft away');
    assert.strictEqual(await pwt('a1'), 10, 'a creature ally 30 ft away');
    assert.strictEqual(await pwt('z1'), undefined, 'not an enemy inside it');
    assert.strictEqual(await pwt(BEX, 'Athletics'), undefined, 'Stealth only');
    const base = (await withDice(0.5, () => rollSkillCheck(SLUG, 'z1', 'Stealth', 15))).total;
    const aided = (await withDice(0.5, () => rollSkillCheck(SLUG, 'a1', 'Stealth', 15))).total;
    assert.strictEqual(aided - base, 10, 'the +10 is in the total');
    f.teardown();
  });

  check('Pass without Trace: the aura moves with the caster — an ally beyond 30 ft gets nothing; and it ends with concentration', async () => {
    await fresh();
    const f = fight({ z1: { gx: 12, gy: 5 } }, true); startRound(f);
    await cast('Pass without Trace', [ARIA]);
    dungeon.positions!.Bex = { gx: 9, gy: 6 }; // 35 ft
    assert.strictEqual(await pwt(BEX), undefined, '35 ft away');
    dungeon.positions!.Aria = { gx: 4, gy: 5 }; // she walks toward Bex: 25 ft
    assert.strictEqual(await pwt(BEX), 10, 'back inside as the aura moves');
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual(await pwt(ARIA), undefined);
    assert.strictEqual(await pwt(BEX), undefined);
    f.teardown();
  });

  check('Pass without Trace: out of a fight it works off the map positions too', async () => {
    await fresh();
    await cast('Pass without Trace', [ARIA]);
    assert.strictEqual((await concentrationOf())?.spellName, 'Pass without Trace');
    assert.strictEqual(await pwt(BEX), 10, 'Bex beside her');
    dungeon.positions!.Bex = { gx: 11, gy: 6 };
    assert.strictEqual(await pwt(BEX), undefined, '45 ft away');
    await breakConcentration(SLUG, ARIA);
  });

  /** Bex hurt to 10 HP with no Hit Dice left (so the Short Rest heals nothing by itself) and a spent 1st-level slot. */
  const hurtBex = () => updateCharacter(SLUG, BEX, c => ({ ...c, currentHp: 10, hitDiceUsed: 5, hitDiceUsedBySize: { 6: 5 }, spellSlotsUsed: [1], resourceUses: {}, spellRestLocks: [] }));

  check('Prayer of Healing: the benefits of a Short Rest (Arcane Recovery gives Bex her slot back) and 2d8 Hit Points', async () => {
    await fresh();
    await hurtBex();
    await withDice(0.5, () => cast('Prayer of Healing', [BEX]));
    const bex = await sheet(BEX);
    assert.strictEqual(bex.currentHp, 20, '10 + 2d8 (5 + 5)');
    assert.strictEqual(bex.spellSlotsUsed?.[0] ?? 0, 0, 'a Short Rest: Arcane Recovery got her 1st-level slot back');
    assert.deepStrictEqual(bex.spellRestLocks, ['Prayer of Healing']);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'Aria spent a 2nd-level slot');
  });

  check('Prayer of Healing: a 3rd-level slot heals 3d8', async () => {
    await fresh();
    await hurtBex();
    await withDice(0.5, () => cast('Prayer of Healing', [BEX], { slotLevel: 3 }));
    assert.strictEqual((await sheet(BEX)).currentHp, 25);
  });

  check('Prayer of Healing: not again on the same creature until it finishes a Long Rest — refused, nothing spent; after one it works', async () => {
    await fresh();
    await hurtBex();
    await withDice(0.5, () => cast('Prayer of Healing', [BEX]));
    await resetSlots();
    await updateCharacter(SLUG, BEX, c => ({ ...c, currentHp: 10 }));
    blocked.length = 0;
    await withDice(0.5, () => cast('Prayer of Healing', [BEX]));
    assert.strictEqual(blocked.length, 1, 'refused');
    assert.strictEqual((await sheet(BEX)).currentHp, 10);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    await updateCharacter(SLUG, BEX, c => ({ ...c, ...applyLongRest(c, true), currentHp: 10, hitDiceUsed: 5, hitDiceUsedBySize: { 6: 5 } }));
    assert.deepStrictEqual((await sheet(BEX)).spellRestLocks ?? [], [], 'a Long Rest lifts it');
    await withDice(0.5, () => cast('Prayer of Healing', [BEX]));
    assert.strictEqual((await sheet(BEX)).currentHp, 20);
  });

  check('Prayer of Healing: one target already prayed for is left out, the rest are healed', async () => {
    await fresh();
    await hurtBex();
    await updateCharacter(SLUG, ARIA, c => ({ ...c, currentHp: 10, hitDiceUsed: 5, spellRestLocks: ['Prayer of Healing'] }));
    await withDice(0.5, () => cast('Prayer of Healing', [ARIA, BEX]));
    assert.strictEqual((await sheet(ARIA)).currentHp, 10, 'Aria was prayed for since her last Long Rest');
    assert.strictEqual((await sheet(BEX)).currentHp, 20);
    await updateCharacter(SLUG, ARIA, c => ({ ...c, spellRestLocks: [] }));
  });

  check('Prayer of Healing: ten minutes of prayer can not be cast in a fight — refused, nothing spent', async () => {
    await fresh();
    await hurtBex();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    blocked.length = 0;
    await cast('Prayer of Healing', [BEX]);
    assert.strictEqual(blocked.length, 1);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    assert.ok(f.aria.hasResource('action'));
    f.teardown();
  });

  /** What `dmg` points of `type` leave Bex with, from 40. */
  const bexTakes = async (f: ReturnType<typeof fight>, dmg: number, type: string) => {
    f.bex!.currentHp = 40;
    await dealDamage(SLUG, 'z1', 'test', f.bex!, dmg, type); // through beforeDamage, where resistances apply
    return 40 - f.bex!.currentHp;
  };
  const saveMode = async (id: string, against: string[]) => (await withDice(0.5, () => rollSavingThrow(SLUG, id, 'con', 15, against))).breakdown?.mode;

  check('Protection from Poison: ends Poisoned, then Resistance to Poison damage and Advantage on saves against Poisoned', async () => {
    await fresh();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    await applyCondition(SLUG, BEX, 'Poisoned', 'z1');
    assert.strictEqual(await saveMode(BEX, ['Poisoned']), 'normal', 'no Advantage before');
    await cast('Protection from Poison', [BEX]);
    assert.ok(!(await hasCondition(BEX, 'Poisoned')), 'cured');
    assert.strictEqual(await bexTakes(f, 10, 'Poison'), 5, 'Poison halved');
    assert.strictEqual(await bexTakes(f, 10, 'Fire'), 10, 'other damage is not');
    assert.strictEqual(await saveMode(BEX, ['Poisoned']), 'advantage', 'a save to avoid or end Poisoned');
    assert.strictEqual(await saveMode(BEX, ['Frightened']), 'normal', 'not a save against something else');
    assert.strictEqual(await saveMode(BEX, []), 'normal');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    f.teardown();
  });

  check('Protection from Poison: castable on someone who is not Poisoned (the protection is the point); it lasts 1 hour', async () => {
    await fresh();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    blocked.length = 0;
    await cast('Protection from Poison', [BEX]);
    assert.strictEqual(blocked.length, 0, blocked.join(' | '));
    assert.strictEqual(await bexTakes(f, 10, 'Poison'), 5);
    await advanceClock(SLUG, 3600 + 1);
    assert.strictEqual(await bexTakes(f, 10, 'Poison'), 10, 'an hour later it has ended');
    assert.strictEqual(await saveMode(BEX, ['Poisoned']), 'normal');
    f.teardown();
  });

  check('Protection from Poison: out of a fight it lands on the ally touched, and a fight started later still has it', async () => {
    await fresh();
    await updateCharacter(SLUG, BEX, c => ({ ...c, conditions: [{ name: 'Poisoned' } as never] }));
    await cast('Protection from Poison', [BEX]);
    assert.ok(!(await hasCondition(BEX, 'Poisoned')));
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    assert.strictEqual(await bexTakes(f, 10, 'Poison'), 5);
    assert.strictEqual(await saveMode(BEX, ['Poisoned']), 'advantage');
    f.teardown();
    await advanceClock(SLUG, 3600 + 1);
  });

  const bonded = (id: string) => getStateEngine(SLUG).hasHookFromSource(id, 'Warding Bond');
  const saveBonus = async (id: string) => (await withDice(0.5, () => rollSavingThrow(SLUG, id, 'wis', 15))).breakdown?.modifiers.find(m => m.label.startsWith('Warding Bond'))?.value;

  check('Warding Bond: the ward gets +1 AC and saves and Resistance to all damage, and the caster takes the same damage it does', async () => {
    await fresh();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    await cast('Warding Bond', [BEX]);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    assert.strictEqual((getStateEngine(SLUG).getHooksOwnedBy(BEX, 'acModifier')[0] as unknown as { value: number })?.value, 1, '+1 AC');
    assert.strictEqual(await saveBonus(BEX), 1, '+1 to saving throws');
    for (const type of ['Fire', 'Slashing']) {
      f.bex!.currentHp = 40; f.aria.currentHp = 40;
      await dealDamage(SLUG, 'z1', 'test', f.bex!, 10, type);
      assert.strictEqual(f.bex!.currentHp, 35, `${type} halved on Bex`);
      assert.strictEqual(f.aria.currentHp, 35, `and Aria takes the same 5`);
    }
    f.aria.currentHp = 40;
    await dealDamage(SLUG, 'z1', 'test', f.aria, 10, 'Fire');
    assert.strictEqual(f.aria.currentHp, 30, 'the caster herself is not warded');
    assert.strictEqual(f.bex!.currentHp, 35, 'and her damage is not passed to Bex');
    f.teardown();
  });

  check('Warding Bond: it ends when the two are more than 60 ft apart, and when the caster drops to 0 HP', async () => {
    await fresh();
    const f = fight({ z1: { gx: 9, gy: 2 } }, true); startRound(f);
    await cast('Warding Bond', [BEX]);
    dungeon.positions!.Aria = { gx: 0, gy: 0 }; dungeon.positions!.Bex = { gx: 12, gy: 9 }; // 60 ft: still on
    await endBondsApart(SLUG);
    assert.ok(bonded(BEX), 'exactly 60 ft is within 60 ft');
    dungeon.positions!.Bex = { gx: 13, gy: 9 }; // 65 ft
    await endBondsApart(SLUG);
    assert.ok(!bonded(BEX), 'beyond 60 ft it ends');
    dungeon.positions = { Aria: { gx: 2, gy: 5 }, Bex: { gx: 2, gy: 6 }, z1: { gx: 9, gy: 2 } };
    f.aria.refillResources(); await resetSlots();
    await cast('Warding Bond', [BEX]);
    assert.ok(bonded(BEX));
    await dealDamage(SLUG, 'z1', 'test', f.aria, 40, 'Fire');
    assert.ok(f.aria.isDown());
    assert.ok(!bonded(BEX), 'the caster at 0 HP: it ends');
    f.bex!.currentHp = 40;
    await dealDamage(SLUG, 'z1', 'test', f.bex!, 10, 'Fire');
    assert.strictEqual(f.bex!.currentHp, 30, 'no Resistance now');
    f.teardown();
  });

  check('Warding Bond: cast again on either of the pair, the old bond ends', async () => {
    await fresh();
    const f = fight({ a1: { gx: 3, gy: 5 }, z1: { gx: 9, gy: 5 } }, true, {}, { allies: ['a1'] }); startRound(f);
    await cast('Warding Bond', [BEX]);
    startRound(f, 2);
    await cast('Warding Bond', ['a1']);
    assert.ok(!bonded(BEX), 'Aria bound someone new: the first bond ends');
    assert.ok(bonded('a1'));
    f.teardown();
  });

  check('Warding Bond: refused, nothing spent — on yourself (another creature), or on an enemy (it must be willing)', async () => {
    await fresh();
    const f = fight({ z1: { gx: 3, gy: 5 } }, true); startRound(f);
    blocked.length = 0;
    await cast('Warding Bond', [ARIA]);
    await cast('Warding Bond', ['z1']);
    assert.strictEqual(blocked.length, 2, blocked.join(' | '));
    assert.ok(!bonded(ARIA) && !bonded('z1'));
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.teardown();
  });

  check('Warding Bond: cast out of a fight it holds into the next one, and runs out after 1 hour', async () => {
    await fresh();
    await cast('Warding Bond', [BEX]);
    assert.ok(bonded(BEX));
    const f = fight({ z1: { gx: 9, gy: 5 } }, true); startRound(f);
    await dealDamage(SLUG, 'z1', 'test', f.bex!, 10, 'Cold');
    assert.strictEqual(f.bex!.currentHp, 35);
    assert.strictEqual(f.aria.currentHp, 35);
    f.teardown();
    await advanceClock(SLUG, 3600 + 1);
    assert.ok(!bonded(BEX));
  });

  // Knock is a transmutation, tested here beside the Arcane Lock it opens.
  check('Knock: a mundane lock within 60 ft is unlocked (a door, a chest) with a knock heard far off; nothing locked there is refused', async () => {
    await fresh(); chats.length = 0;
    const d = door('door-k1', { x: 7, y: 5 }, { doorState: 'locked', requiresKeyId: 'k', lockpickDC: 15 });
    await castAt('Knock', ['door-k1'], 2);
    assert.strictEqual(d.doorState, 'closed', 'unlocked, not opened');
    assert.ok(chats.some(c => /knock/i.test(c) && /300/.test(c)), chats.join(' | '));
    const c = chest('chest-k');
    c.locked = true;
    await resetSlots();
    await castAt('Knock', ['chest-k'], 2);
    assert.strictEqual(c.locked, false);
    door('door-k2', { x: 7, y: 6 });
    await resetSlots(); blocked.length = 0;
    await castAt('Knock', ['door-k2'], 2);
    assert.strictEqual(blocked.length, 1, 'a door that isn’t locked');
    dungeon.entities = dungeon.entities.filter(e => !['door-k1', 'door-k2', 'chest-k'].includes(e.id));
  });

  check('Knock on an Arcane Lock: suppressed for 10 minutes — anyone opens it then — and locked again after', async () => {
    await fresh();
    const d = door('door-k3');
    await castAt('Arcane Lock', ['door-k3', ARIA], 2);
    assert.ok(await toggleDoor(SLUG, 'door-k3', 'Bex'), 'Bex is shut out');
    await resetSlots();
    await castAt('Knock', ['door-k3'], 2);
    assert.strictEqual(await toggleDoor(SLUG, 'door-k3', 'Bex'), null, 'suppressed: Bex opens it');
    assert.strictEqual(await toggleDoor(SLUG, 'door-k3', 'Bex'), null, 'and shuts it');
    await advanceClock(SLUG, 601);
    assert.ok(await toggleDoor(SLUG, 'door-k3', 'Bex'), 'ten minutes on, the Arcane Lock holds again');
    assert.strictEqual(d.doorState, 'locked');
    dungeon.entities = dungeon.entities.filter(e => e.id !== 'door-k3');
  });
});
