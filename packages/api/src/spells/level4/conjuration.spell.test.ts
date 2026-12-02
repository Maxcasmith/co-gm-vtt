import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { getCharacter, loadPartyAllies, savePartyAllies } from '@/storage.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { triggerHazardsAtTurnStart } from '@/combat/runtime/hazards.ts';
import { SLUG, chats, blocked, beginTurn, clearWall, withWall, aria, attackAt, plainSwing, sleep, bootFixture, castAt, check, concentrationOf, conditionsOf, dungeon, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria'), BEX = idOf('Bex');
const stepTo = async (id: string, gx: number, gy: number) => { const from = dungeon.positions![id]!; dungeon.positions![id] = { gx, gy }; await checkMovementTriggers(SLUG, id, from.gx, from.gy, gx, gy); };

describe('Level 4 conjuration', () => {
  beforeAll(async () => {
    await bootFixture('level4-conjuration');
    await setLevel(7);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check("Evard's Black Tentacles: a 20 ft square of Difficult Terrain; each creature in it makes a Str save — 3d6 Bludgeoning and Restrained while she concentrates; entering it is a save too", async () => {
    await resetSlots(); dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 13, gy: 5 } }); startRound(f);
    await withDice(0.5, () => castAt("Evard's Black Tentacles", ['z1'], 4, { originGx: 8.5, originGy: 5.5 })); // 3d6 at 4s
    assert.strictEqual(hpOf(f, 'z1'), 100 - 12);
    assert.ok(conditionsOf(f, 'z1').includes('Restrained'));
    assert.ok((dungeon.hazardCells ?? []).some(h => h.gx === 8 && h.gy === 5 && h.multiplier === 2), 'Difficult Terrain');
    assert.strictEqual((await concentrationOf())?.spellName, "Evard's Black Tentacles");
    await withDice(0.5, () => stepTo('z2', 10, 5));
    assert.strictEqual(hpOf(f, 'z2'), 100 - 12, 'walked in: the save, failed');
    assert.ok(conditionsOf(f, 'z2').includes('Restrained'));
    await breakConcentration(SLUG, ARIA);
    assert.ok(!conditionsOf(f, 'z1').includes('Restrained') && !conditionsOf(f, 'z2').includes('Restrained'), 'freed when it ends');
    f.teardown();
  });

  check("Evard's Black Tentacles: a Restrained creature's action on a Str (Athletics) check against her DC frees it", async () => {
    await resetSlots(); dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0.5, () => castAt("Evard's Black Tentacles", ['z1'], 4, { originGx: 8.5, originGy: 5.5 }));
    const hook = getStateEngine(SLUG).getHooksOwnedBy('z1', 'recurringDamage')[0] as unknown as { attemptEscape: (e: unknown) => Promise<{ succeeded: boolean } | null> };
    const failed = await withDice(0, () => hook.attemptEscape(getStateEngine(SLUG)));
    assert.strictEqual(failed?.succeeded, false);
    const freed = await withDice(0.999, () => hook.attemptEscape(getStateEngine(SLUG)));
    assert.strictEqual(freed?.succeeded, true);
    assert.ok(!conditionsOf(f, 'z1').includes('Restrained'));
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
  check('Conjure Minor Elementals: her attack hits on a creature within 15 ft of her deal 2d8 more of the element she picks; one farther off gets nothing', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 9, gy: 5 } }); startRound(f);
    await castAt('Conjure Minor Elementals', [ARIA], 4, { chosenMode: 'Fire' }); // a Self spell goes out with its caster as the target
    assert.strictEqual((await concentrationOf())?.spellName, 'Conjure Minor Elementals');
    f.aria.refillResources();
    await withDice(0.9, () => plainSwing('z1')); // d20 19; longsword 8 + 2d8 (8s) 16
    assert.strictEqual(hpOf(f, 'z1'), 100 - 24);
    f.aria.refillResources();
    await withDice(0.9, () => attackAt('Fire Bolt', ['z2'], 0)); // 35 ft away
    assert.ok(100 - hpOf(f, 'z2') <= 20, 'no extra dice beyond 15 ft');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Conjure Woodland Beings: a 10 ft Emanation of spirits around her — a foe in it makes a Wis save, 5d8 Force or half; it moves with her', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 11, gy: 5 } }); startRound(f);
    await withDice(0.5, () => castAt('Conjure Woodland Beings', [], 4)); // 5d8 at 5s = 25
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [75, 100]);
    await withDice(0.5, async () => { aria.emit('token:move', { tokenId: 'Aria', gx: 9, gy: 5 }); await sleep(900); });
    assert.strictEqual(hpOf(f, 'z2'), 75, 'it came over z2');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
  check('Dimension Door: she teleports up to 500 ft — even to a spot she can’t see — taking a willing creature beside her, who lands within 5 ft', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 13, gy: 0 } }, true); startRound(f);
    dungeon.positions!.Aria = { gx: 2, gy: 5 }; dungeon.positions!.Bex = { gx: 2, gy: 6 };
    const wall: [number, number][] = [[5, 3], [5, 4], [5, 5], [5, 6], [5, 7], [5, 8]];
    withWall(wall);
    await castAt('Dimension Door', [BEX], 4, { originGx: 11.5, originGy: 8.5 });
    clearWall(wall);
    assert.deepStrictEqual(dungeon.positions!.Aria, { gx: 11, gy: 8 }, 'through the wall');
    const b = dungeon.positions!.Bex!;
    assert.ok(Math.max(Math.abs(b.gx - 11), Math.abs(b.gy - 8)) === 1, `Bex beside her (${b.gx},${b.gy})`);
    f.teardown();
  });

  check('Dimension Door: landing on an occupied space — 4d6 Force and no teleport (the slot is spent)', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 10, gy: 5 } }); startRound(f);
    await withDice(0.5, () => castAt('Dimension Door', [], 4, { originGx: 10.5, originGy: 5.5 }));
    assert.deepStrictEqual(dungeon.positions!.Aria, { gx: 2, gy: 5 }, 'still where she was');
    assert.strictEqual(f.aria.currentHp, 40 - 16, '4d6 at 4s');
    assert.strictEqual((await getCharacter(SLUG, ARIA))!.spellSlotsUsed?.[3], 1);
    f.aria.currentHp = 40;
    f.teardown();
  });
  const named = (n: string) => dungeon.entities.find(e => e.rolling && e.name === n);

  check('Guardian of Faith: a Large spectral guardian in an open space; an enemy moving within 10 ft or starting its turn there makes a Dex save — 20 Radiant, half on a save; it vanishes after dealing 60', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 9, gy: 5 }, z2: { gx: 13, gy: 9 } }, true); startRound(f);
    dungeon.positions!.Bex = { gx: 7, gy: 6 };
    await withDice(0, () => castAt('Guardian of Faith', [], 4, { originGx: 8.5, originGy: 5.5 }));
    assert.ok(named('Guardian of Faith'));
    assert.strictEqual(hpOf(f, 'z1'), 100, 'no save as it appears');
    f.z.z1!.refillResources();
    await withDice(0, () => triggerHazardsAtTurnStart(SLUG, f.z.z1!));
    assert.strictEqual(hpOf(f, 'z1'), 80, '20 Radiant');
    assert.strictEqual(f.bex!.currentHp, 40, 'Bex beside it is spared');
    f.z.z1!.refillResources();
    await withDice(0, () => triggerHazardsAtTurnStart(SLUG, f.z.z1!));
    f.z.z1!.refillResources();
    await withDice(0, () => triggerHazardsAtTurnStart(SLUG, f.z.z1!));
    assert.strictEqual(hpOf(f, 'z1'), 40, '60 dealt');
    assert.ok(!named('Guardian of Faith'), 'and it is gone');
    f.teardown();
  });

  check("Mordenkainen's Faithful Hound: an invisible watchdog; at the start of each of her turns it bites one enemy within 5 ft — Dex save or 4d8 Force", async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    await castAt("Mordenkainen's Faithful Hound", [], 4, { originGx: 8.5, originGy: 5.5 });
    assert.ok(named("Mordenkainen's Faithful Hound"));
    await withDice(0.5, () => beginTurn(ARIA, 2, true)); // 4d8 at 5s = 20; z1's weak Dex fails
    assert.strictEqual(hpOf(f, 'z1'), 80);
    f.z.z1!.creature!.stats = { ...f.z.z1!.creature!.stats, dex: 30 };
    await withDice(0.5, () => beginTurn(ARIA, 3, true));
    assert.strictEqual(hpOf(f, 'z1'), 80, 'a made save: nothing');
    f.teardown();
  });
  const insects = async () => (await loadPartyAllies(SLUG)).filter(a => a.summonedBy === 'Giant Insect');

  check('Giant Insect: a giant spider (her pick) joins her — AC 11 + 4, 30 HP, a Poison Jab at her spell attack bonus for 1d6 + 3 + 4; it vanishes when her concentration ends', async () => {
    await savePartyAllies(SLUG, []); await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    blocked.length = 0;
    await castAt('Giant Insect', [ARIA], 4, { chosenMode: 'Giant Spider' });
    const [bug] = await insects();
    assert.ok(bug, 'summoned ' + blocked.join(' | '));
    assert.deepStrictEqual([bug!.name, bug!.ac, bug!.hp, bug!.ownerId], ['Giant Spider', 15, 30, ARIA]);
    assert.deepStrictEqual(bug!.attacks.map(a => [a.name, a.bonus, a.damage, a.damageType]), [['Poison Jab', 6, '1d6+7', 'Piercing']]);
    assert.strictEqual((await concentrationOf())?.spellName, 'Giant Insect');
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual((await insects()).length, 0, 'gone with her concentration');
    f.teardown();
  });

  check('Giant Insect: a 5th-level slot — AC 16, 40 HP, +5 damage', async () => {
    await savePartyAllies(SLUG, []); await resetSlots(); await setLevel(9);
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Giant Insect', [ARIA], 5, { chosenMode: 'Giant Wasp' });
    const [bug] = await insects();
    assert.deepStrictEqual([bug!.name, bug!.ac, bug!.hp, bug!.attacks[0]!.damage, bug!.multiattack], ['Giant Wasp', 16, 40, '1d6+8', 2], 'two Jabs from a 5th-level slot');
    await breakConcentration(SLUG, ARIA); await setLevel(7);
    f.teardown();
  });
  check("Leomund's Secret Chest: the chest and everything in it goes to the Ethereal Plane until she recalls it — the DM is told", async () => {
    await resetSlots(); chats.length = 0;
    await castAt("Leomund's Secret Chest", [], 4);
    const line = chats.find(c => c.includes('Secret Chest')) ?? '';
    assert.match(line, /Ethereal Plane/, line);
    assert.match(line, /DM:/);
    assert.strictEqual((await getCharacter(SLUG, ARIA))!.spellSlotsUsed?.[3], 1);
  });
});
