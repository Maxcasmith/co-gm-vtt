import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { getCharacter, loadPartyAllies, savePartyAllies } from '@/storage.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { triggerHazardsAtTurnEnd, triggerHazardsAtTurnStart } from '@/combat/runtime/hazards.ts';
import { SLUG, beginTurn, blocked, chats, bootFixture, castAt, check, concentrationOf, conditionsOf, dungeon, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 5 conjuration', () => {
  beforeAll(async () => {
    await bootFixture('level5-conjuration');
    await setLevel(9);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  const cloud = () => dungeon.entities.find(e => e.rolling && e.name === 'Cloudkill');
  const cellsOfCloud = () => (dungeon.hazardCells ?? []).filter(h => h.spell?.name === 'Cloudkill');

  check('Cloudkill: a 20-ft sphere of fog — everyone in it saves (Con) at once, 5d8 Poison, half on a success; it Heavily Obscures; at the end of a turn in it, the save again', async () => {
    await resetSlots(); dungeon.entities = []; dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 10, gy: 6 } }); startRound(f);
    await withDice(0, () => castAt('Cloudkill', [], 5, { originGx: 8, originGy: 5 })); // 5d8 at 1s = 5
    assert.strictEqual((await concentrationOf())?.spellName, 'Cloudkill');
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [95, 95], 'both in it, both fail');
    assert.ok(cellsOfCloud().length > 0 && cellsOfCloud().every(h => h.obscures), 'Heavily Obscured');
    f.z.z1!.refillResources(); // its own turn
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z1!));
    assert.strictEqual(hpOf(f, 'z1'), 90, 'ending its turn there');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!cloud() && !cellsOfCloud().length, 'gone with her concentration');
    f.teardown();
  });

  check('Cloudkill: at the start of each of her turns it rolls 10 ft away from her — a creature it moves onto saves', async () => {
    await resetSlots(); dungeon.entities = []; dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 13, gy: 5 } }); startRound(f);
    await withDice(0.999, () => castAt('Cloudkill', [], 5, { originGx: 8, originGy: 5 })); // z1 is 5 cells off: outside
    assert.strictEqual(hpOf(f, 'z1'), 100);
    await withDice(0, () => beginTurn(ARIA, 2, true));
    assert.deepStrictEqual([cloud()?.x, cloud()?.y], [10, 5], 'two cells on, away from her');
    assert.strictEqual(hpOf(f, 'z1'), 95, 'it rolled onto z1, who failed');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Conjure Elemental: a spirit (fire) — no harm as it appears; a foe starting its turn within 5 ft saves (Dex) or takes 8d8 Fire and is Restrained; while it holds one, nobody else saves', async () => {
    await resetSlots(); dungeon.entities = []; dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 9, gy: 5 }, z2: { gx: 9, gy: 6 } }); startRound(f);
    await withDice(0, () => castAt('Conjure Elemental', [], 5, { originGx: 8, originGy: 5, chosenMode: 'Fire' }));
    assert.strictEqual((await concentrationOf())?.spellName, 'Conjure Elemental');
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [100, 100], 'no save as it appears');
    await withDice(0, () => triggerHazardsAtTurnStart(SLUG, f.z.z1!));
    assert.strictEqual(hpOf(f, 'z1'), 92, '8d8 at 1s');
    assert.ok(conditionsOf(f, 'z1').includes('Restrained'));
    await withDice(0, () => triggerHazardsAtTurnStart(SLUG, f.z.z2!));
    assert.strictEqual(hpOf(f, 'z2'), 100, 'it already holds z1');
    assert.ok(!conditionsOf(f, 'z2').includes('Restrained'));
    f.teardown();
    await breakConcentration(SLUG, ARIA);
  });

  check('Conjure Elemental: the Restrained creature saves at the start of each of its turns — a failure is 4d8 more, a success frees it (and the spirit can take another); it all ends with her concentration', async () => {
    await resetSlots(); dungeon.entities = []; dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 9, gy: 5 }, z2: { gx: 9, gy: 6 } }); startRound(f);
    await withDice(0, () => castAt('Conjure Elemental', [], 5, { originGx: 8, originGy: 5, chosenMode: 'Fire' }));
    await withDice(0, () => triggerHazardsAtTurnStart(SLUG, f.z.z1!)); // 92, Restrained
    await withDice(0, () => beginTurn('z1', 2));
    assert.strictEqual(hpOf(f, 'z1'), 88, 'failed again: 4d8 at 1s');
    assert.ok(conditionsOf(f, 'z1').includes('Restrained'));
    await withDice(0.999, () => beginTurn('z1', 3));
    assert.strictEqual(hpOf(f, 'z1'), 88, 'saved: no damage');
    assert.ok(!conditionsOf(f, 'z1').includes('Restrained'), 'free');
    f.z.z2!.refillResources();
    await withDice(0, () => triggerHazardsAtTurnStart(SLUG, f.z.z2!));
    assert.ok(conditionsOf(f, 'z2').includes('Restrained'), 'the spirit takes z2 now');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!conditionsOf(f, 'z2').includes('Restrained'), 'freed when the spell ends');
    assert.ok(!dungeon.entities.some(e => e.name === 'Conjure Elemental'), 'the spirit is gone');
    f.teardown();
  });

  const dragons = async () => (await loadPartyAllies(SLUG)).filter(a => a.summonedBy === 'Summon Dragon');

  check('Summon Dragon: a Draconic Spirit joins her — a Large Dragon, AC 14 + 5, 50 HP, two Rends a turn at her spell attack for 1d6 + 4 + 5; she shares the Resistance she picked (Fire) while it lasts', async () => {
    await savePartyAllies(SLUG, []); await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Summon Dragon', [ARIA], 5, { chosenMode: 'Fire' });
    const [d] = await dragons();
    assert.ok(d, 'summoned');
    assert.deepStrictEqual([d!.name, d!.creatureType, d!.size, d!.ac, d!.hp, d!.ownerId, d!.multiattack], ['Draconic Spirit', 'Dragon', 'Large', 19, 50, ARIA, 2]);
    const sheet = (await getCharacter(SLUG, ARIA))!;
    const spellAttack = Math.floor((sheet.stats.int - 10) / 2) + (sheet.proficiencyBonus ?? 2);
    assert.deepStrictEqual(d!.attacks.map(a => [a.name, a.bonus, a.damage, a.damageType]), [['Rend', spellAttack, '1d6+9', 'Piercing']]);
    assert.ok(['Acid', 'Cold', 'Fire', 'Lightning', 'Poison'].every(t => d!.damageResistances?.includes(t)), 'its own Resistances');
    assert.strictEqual((await concentrationOf())?.spellName, 'Summon Dragon');
    await withDice(0.999, () => dealDamage(SLUG, 'z1', 'Breath', f.aria, 10, 'Fire'));
    assert.strictEqual(f.aria.currentHp, 35, 'Fire halved for her');
    await withDice(0.999, () => dealDamage(SLUG, 'z1', 'Breath', f.aria, 10, 'Cold'));
    assert.strictEqual(f.aria.currentHp, 25, 'Cold not — she picked Fire');
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual((await dragons()).length, 0, 'gone with her concentration');
    await dealDamage(SLUG, 'z1', 'Breath', f.aria, 10, 'Fire');
    assert.strictEqual(f.aria.currentHp, 15, 'and the shared Resistance');
    f.aria.currentHp = 40;
    f.teardown();
  });

  check('Insect Plague: a 20-ft sphere of locusts — everyone in it saves (Con) at once, 4d10 Piercing, half on a success; its ground is Difficult Terrain; ending a turn there is the save again; it stays put', async () => {
    await resetSlots(); dungeon.entities = []; dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Insect Plague', [], 5, { originGx: 8, originGy: 5 })); // 4d10 at 1s = 4
    assert.strictEqual(hpOf(f, 'z1'), 96);
    const swarm = (dungeon.hazardCells ?? []).filter(h => h.spell?.name === 'Insect Plague');
    assert.ok(swarm.length > 0 && swarm.every(h => h.multiplier === 2), 'Difficult Terrain');
    f.z.z1!.refillResources();
    await withDice(0.999, () => triggerHazardsAtTurnEnd(SLUG, f.z.z1!)); // a 20 saves: half of 40
    assert.strictEqual(hpOf(f, 'z1'), 76);
    await beginTurn(ARIA, 2, true);
    assert.deepStrictEqual([dungeon.entities.find(e => e.name === 'Insect Plague')?.x], [8], 'no drift');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!(dungeon.hazardCells ?? []).some(h => h.spell?.name === 'Insect Plague'), 'gone with her concentration');
    f.teardown();
  });

  check('Insect Plague: one more d10 per slot level above 5th', async () => {
    await resetSlots(); await setLevel(11); dungeon.entities = []; dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Insect Plague', [], 6, { originGx: 8, originGy: 5 }));
    assert.strictEqual(hpOf(f, 'z1'), 95, '5d10 at 1s');
    await breakConcentration(SLUG, ARIA); await setLevel(9);
    f.teardown();
  });

  check('Teleportation Circle: a minute’s casting, so not in a fight; out of one the DM is told the destination circle and that the portal stays open to the end of her next turn', async () => {
    await resetSlots(); blocked.length = 0;
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    await castAt('Teleportation Circle', [], 5, { question: 'the circle in the Mages’ Guild' });
    assert.strictEqual((await getCharacter(SLUG, ARIA))?.spellSlotsUsed?.[4] ?? 0, 0, 'refused in a fight');
    f.teardown();
    await resetSlots(); chats.length = 0;
    await castAt('Teleportation Circle', [], 5, { question: 'the circle in the Mages’ Guild' });
    assert.ok(chats.some(c => /Mages’ Guild/.test(c) && /DM:/.test(c)), chats.join(' | '));
  });

  check('Tree Stride: she can step from tree to tree within 500 ft while she concentrates — the DM is told; it holds her concentration', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Tree Stride', [ARIA], 5, { question: 'the old oak by the ford' });
    assert.ok(chats.some(c => /Tree Stride/.test(c) && /DM:/.test(c)), chats.join(' | '));
    assert.strictEqual((await concentrationOf())?.spellName, 'Tree Stride');
    await breakConcentration(SLUG, ARIA);
  });
});
