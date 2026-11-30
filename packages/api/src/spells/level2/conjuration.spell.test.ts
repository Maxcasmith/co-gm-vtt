import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { loadPartyAllies, savePartyAllies, updateCharacter } from '@/storage.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { markPlayerDead } from '@/combat/runtime/deathSaves.ts';
import { triggerHazardsAtTurnEnd, triggerHazardsAtTurnStart } from '@/combat/runtime/hazards.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { getStateEngine } from '@/state.ts';
import type { RecurringDamageHook } from '@/combat/stateEngine/hooks/RecurringDamageHook.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { aria, blocked, clearWall, conditionsOf, withWall, bootFixture, concentrationOf, castAt, check, dungeon, fight, hpOf, idOf, sleep, withDice, resetSlots, rosterNames, SLUG, setLevel, shutdownFixture, slotsUsed, startRound } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const steeds = async () => (await loadPartyAllies(SLUG)).filter(a => a.summonedBy === 'Find Steed');
const fresh = async () => { await savePartyAllies(SLUG, []); await resetSlots(); await updateCharacter(SLUG, ARIA, c => ({ ...c, deathState: undefined as never, death: undefined as never })); };

describe('Level 2 conjuration', () => {
  beforeAll(async () => {
    await bootFixture('level2-conjuration');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Find Steed: a Large Otherworldly Steed of the type picked — AC 10 + 2, 5 + 20 HP, Speed 60, a Slam at her spell attack bonus for 1d8 + 2 of its type', async () => {
    await fresh();
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Find Steed', [ARIA], 2, { chosenMode: 'Celestial' });
    const [steed, ...more] = await steeds();
    assert.ok(steed, 'summoned');
    assert.strictEqual(more.length, 0);
    assert.deepStrictEqual([steed.size, steed.creatureType, steed.ac, steed.hp, steed.speed, steed.ownerId], ['Large', 'Celestial', 12, 25, 60, ARIA]);
    // A wizard 5 with Int 16: +3 and Proficiency +3.
    assert.deepStrictEqual(steed.attacks.map(a => [a.name, a.bonus, a.damage, a.damageType]), [['Otherworldly Slam', 6, '1d8+2', 'Radiant']]);
    assert.deepStrictEqual([steed.stats.str, steed.stats.dex, steed.stats.con, steed.stats.int, steed.stats.wis, steed.stats.cha], [18, 12, 14, 6, 12, 8]);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    assert.ok(f.enc.findParticipant(steed.id), 'it joins the fight on her side');
    f.teardown();
  });

  check('Find Steed: a 3rd-level slot uses 3 for the spell\'s level, and the type sets the Slam\'s damage (Fiend: Necrotic, Fey: Psychic)', async () => {
    await fresh();
    await castAt('Find Steed', [ARIA], 3, { chosenMode: 'Fiend' });
    const [fiend] = await steeds();
    assert.deepStrictEqual([fiend!.creatureType, fiend!.ac, fiend!.hp, fiend!.attacks[0]!.damage, fiend!.attacks[0]!.damageType], ['Fiend', 13, 35, '1d8+3', 'Necrotic']);
    await resetSlots();
    await castAt('Find Steed', [ARIA], 2, { chosenMode: 'Fey' });
    const all = await steeds();
    assert.strictEqual(all.length, 1, 'casting it again replaces the steed she had');
    assert.deepStrictEqual([all[0]!.creatureType, all[0]!.attacks[0]!.damageType], ['Fey', 'Psychic']);
  });

  check('Find Steed: no pick (or one the spell does not offer) is a Celestial', async () => {
    await fresh();
    await castAt('Find Steed', [ARIA], 2);
    assert.strictEqual((await steeds())[0]!.creatureType, 'Celestial');
    await fresh();
    await castAt('Find Steed', [ARIA], 2, { chosenMode: 'Dragon' });
    assert.strictEqual((await steeds())[0]!.creatureType, 'Celestial');
  });

  check('Find Steed: it disappears at 0 Hit Points, and when its caster dies', async () => {
    await fresh();
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Find Steed', [ARIA], 2, { chosenMode: 'Fey' });
    const [steed] = await steeds();
    await applyDamageToCreature(SLUG, steed!.id, 25);
    assert.deepStrictEqual(await steeds(), [], 'at 0 HP');
    await resetSlots(); f.aria.refillResources();
    await castAt('Find Steed', [ARIA], 2, { chosenMode: 'Fey' });
    assert.strictEqual((await steeds()).length, 1);
    await markPlayerDead(SLUG, f.aria, ARIA);
    assert.deepStrictEqual(await steeds(), [], 'its caster died: it is gone');
    f.teardown();
    await fresh();
  });

  check('Find Steed: cast out of a fight it is summoned for the next one', async () => {
    await fresh();
    await castAt('Find Steed', [ARIA], 2, { chosenMode: 'Celestial' });
    assert.deepStrictEqual(await rosterNames(), ['Otherworldly Steed']);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await fresh();
  });

  const sphere = () => dungeon.entities.find(e => e.rolling && e.name === 'Flaming Sphere');
  const sphereCells = () => (dungeon.hazardCells ?? []).filter(h => h.spell?.name === 'Flaming Sphere');
  const rollTo = async (gx: number, gy: number) => { aria.emit('combat:hazard:move', { hazardId: sphere()!.id, gx, gy }); await sleep(1200); };
  const sphereAt = async (gx: number, gy: number, slot = 2) => castAt('Flaming Sphere', [], slot, { originGx: gx, originGy: gy });

  check('Flaming Sphere: a sphere of fire on the ground where she aims, shedding light; nobody saves when it appears', async () => {
    await fresh();
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await sphereAt(5, 5);
    const s = sphere();
    assert.ok(s, 'placed');
    assert.deepStrictEqual([s.x, s.y, s.emission], [5, 5, 40], 'bright 20 ft and dim 20 ft more');
    assert.strictEqual(sphereCells().length, 9, 'its 5 ft reach: the 3x3 around it');
    assert.strictEqual(hpOf(f, 'z1'), 100, 'appearing next to a creature is no save');
    assert.strictEqual((await concentrationOf())?.spellName, 'Flaming Sphere', 'held by her concentration');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Flaming Sphere: a creature that ends its turn within 5 ft saves (Dex) — 2d6 Fire, half on a success; one farther off does not', async () => {
    await fresh();
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 9, gy: 5 } }); startRound(f);
    await sphereAt(5, 5);
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z1!));
    assert.strictEqual(hpOf(f, 'z1'), 98, 'failed: 2d6 at 1s');
    await withDice(0.999, () => triggerHazardsAtTurnEnd(SLUG, f.z.z1!));
    assert.strictEqual(hpOf(f, 'z1'), 98 - 6, 'saved: half of 12');
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z2!));
    assert.strictEqual(hpOf(f, 'z2'), 100, '20 ft away');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Flaming Sphere: a 3rd-level slot burns for 3d6', async () => {
    await fresh();
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await sphereAt(5, 5, 3);
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z1!));
    assert.strictEqual(hpOf(f, 'z1'), 97);
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Flaming Sphere: a Bonus Action rolls it up to 30 ft; rolled into a creature, that creature saves and the sphere stops; one roll a turn', async () => {
    await fresh();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await sphereAt(5, 5);
    await withDice(0, () => rollTo(10, 5));
    assert.deepStrictEqual([sphere()!.x, sphere()!.y], [7, 5], 'it stops against the creature in its way');
    assert.strictEqual(hpOf(f, 'z1'), 98, 'which saved and failed');
    assert.ok(!f.aria.hasResource('bonusAction'), 'its Bonus Action');
    assert.ok(sphereCells().every(h => Math.abs(h.gx - 7) <= 1 && Math.abs(h.gy - 5) <= 1), 'the burning ground moved with it');
    await withDice(0, () => rollTo(7, 8));
    assert.deepStrictEqual([sphere()!.x, sphere()!.y], [7, 5], 'no Bonus Action left: it stays');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Flaming Sphere: refused — a roll past 30 ft, out of range; and it ends (sphere and fire) with her concentration', async () => {
    await fresh();
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await sphereAt(5, 5);
    blocked.length = 0;
    await rollTo(12, 5);
    assert.deepStrictEqual([sphere()!.x, blocked.length], [5, 1], '35 ft: refused');
    assert.ok(f.aria.hasResource('bonusAction'), 'nothing spent');
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual(sphere(), undefined);
    assert.strictEqual(sphereCells().length, 0);
    f.teardown();
  });

  check('Flaming Sphere: an occupied space is refused, nothing spent', async () => {
    await fresh();
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    blocked.length = 0;
    await sphereAt(6, 5);
    assert.strictEqual(blocked.length, 1);
    assert.strictEqual(sphere(), undefined);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.teardown();
  });

  const mistyTo = (gx: number, gy: number) => castAt('Misty Step', [ARIA], 2, { originGx: gx, originGy: gy });
  const ariaAt = () => dungeon.positions!.Aria;

  check('Misty Step: a Bonus Action teleports her up to 30 ft to a space she can see; her Action is still there', async () => {
    await fresh();
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await mistyTo(8, 5);
    assert.deepStrictEqual(ariaAt(), { gx: 8, gy: 5 }, '30 ft away');
    assert.ok(!f.aria.hasResource('bonusAction'));
    assert.ok(f.aria.hasResource('action'));
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    f.teardown();
  });

  check('Misty Step: refused, nothing spent — beyond 30 ft, an occupied space, a wall, or a space behind a wall', async () => {
    await fresh();
    const f = fight({ z1: { gx: 4, gy: 5 } }); startRound(f);
    const wall: [number, number][] = [[3, 2], [3, 3], [3, 4], [3, 6], [3, 7]];
    withWall(wall);
    try {
      blocked.length = 0;
      for (const [gx, gy] of [[9, 5], [4, 5], [3, 3], [4, 2]] as const) await mistyTo(gx, gy);
      assert.strictEqual(blocked.length, 4, blocked.join(' | '));
      assert.deepStrictEqual(ariaAt(), { gx: 2, gy: 5 });
      assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
      assert.ok(f.aria.hasResource('bonusAction'));
    } finally { clearWall(wall); }
    f.teardown();
  });

  check('Misty Step: teleporting away from an enemy provokes no Opportunity Attack', async () => {
    await fresh();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    const hp = f.aria.currentHp;
    await mistyTo(7, 5);
    assert.deepStrictEqual(ariaAt(), { gx: 7, gy: 5 });
    assert.strictEqual(f.aria.currentHp, hp, 'no attack landed');
    assert.ok(f.z.z1!.hasResource('reaction'), 'the zombie kept its Reaction');
    f.teardown();
  });

  check('Misty Step: out of a fight it moves her on the map too', async () => {
    await fresh();
    dungeon.positions = { Aria: { gx: 2, gy: 5 }, Bex: { gx: 2, gy: 6 } };
    await mistyTo(6, 2);
    assert.deepStrictEqual(ariaAt(), { gx: 6, gy: 2 });
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    dungeon.positions.Aria = { gx: 2, gy: 5 };
  });

  // A 20 ft cube on the corner (6,5): cells x 4-7, y 3-6.
  const webAt = (dice = 0) => withDice(dice, () => castAt('Web', ['z1'], 2, { originGx: 6, originGy: 5 }));
  const webCells = () => (dungeon.hazardCells ?? []).filter(h => h.spell?.name === 'Web');
  const restrained = (f: ReturnType<typeof fight>, id: string) => conditionsOf(f, id).includes('Restrained');
  const webHolds = (id: string) => getStateEngine(SLUG).getHooksOwnedBy(id, 'recurringDamage').filter(h => h.source === 'Web') as RecurringDamageHook[];

  check('Web: a 20 ft cube of Difficult Terrain; a creature in it when it is cast saves (Dex) or is Restrained; she concentrates', async () => {
    await fresh();
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 9, gy: 5 } }); startRound(f);
    await webAt(0);
    assert.strictEqual(webCells().length, 16);
    assert.ok(webCells().every(h => h.multiplier === 2), 'Difficult Terrain');
    assert.ok(restrained(f, 'z1'), 'failed: Restrained');
    assert.ok(!restrained(f, 'z2'), 'outside the webs');
    assert.strictEqual((await concentrationOf())?.spellName, 'Web');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Web: the first time a creature enters it on a turn it saves; a second entry that turn does not', async () => {
    await fresh();
    const f = fight({ z1: { gx: 12, gy: 8 }, z2: { gx: 9, gy: 5 } }); startRound(f);
    await webAt(0);
    await withDice(0.999, () => checkMovementTriggers(SLUG, 'z2', 9, 5, 7, 5));
    assert.ok(!restrained(f, 'z2'), 'it saved');
    await withDice(0, () => checkMovementTriggers(SLUG, 'z2', 7, 5, 6, 5));
    assert.ok(!restrained(f, 'z2'), 'no second save the same turn');
    f.z.z2!.refillResources(); // its next turn
    await withDice(0, () => checkMovementTriggers(SLUG, 'z2', 6, 5, 5, 5));
    assert.ok(restrained(f, 'z2'), 'a new turn, a new save: failed');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Web: a creature that starts its turn in it saves; one already stuck does not save again', async () => {
    await fresh();
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 6, gy: 4 } }); startRound(f);
    await withDice(0.999, () => castAt('Web', ['z1', 'z2'], 2, { originGx: 6, originGy: 5 }));
    assert.ok(!restrained(f, 'z1') && !restrained(f, 'z2'), 'both saved at the cast');
    f.z.z1!.refillResources();
    await withDice(0, () => triggerHazardsAtTurnStart(SLUG, f.z.z1!));
    assert.ok(restrained(f, 'z1'), 'start of its turn there: failed');
    f.z.z1!.refillResources();
    await withDice(0, () => triggerHazardsAtTurnStart(SLUG, f.z.z1!));
    assert.strictEqual(webHolds('z1').length, 1, 'held once, not stacked');
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z2!));
    assert.ok(!restrained(f, 'z2'), 'ending a turn there is not a trigger');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Web: an Athletics check against her DC frees a creature; and breaking concentration clears the webs and everyone they hold', async () => {
    await fresh();
    const f = fight({ z1: { gx: 5, gy: 5 }, z2: { gx: 6, gy: 4 } }); startRound(f);
    await withDice(0, () => castAt('Web', ['z1', 'z2'], 2, { originGx: 6, originGy: 5 }));
    assert.ok(restrained(f, 'z1') && restrained(f, 'z2'));
    const [hold] = webHolds('z1');
    assert.strictEqual((await withDice(0.999, () => hold!.attemptEscape(getStateEngine(SLUG))))?.succeeded, true);
    assert.ok(!restrained(f, 'z1'), 'broke free');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!restrained(f, 'z2'), 'the spell ended: free');
    assert.strictEqual(webCells().length, 0, 'and the webs are gone');
    f.teardown();
  });
});
