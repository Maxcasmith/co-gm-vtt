import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { triggerHazardsAtTurnEnd } from '@/combat/runtime/hazards.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { SLUG, aria, bootFixture, castAt, chats, check, concentrationOf, conditionsOf, dungeon, fight, hasCondition, hpOf, idOf, resetSlots, setLevel, shutdownFixture, sleep, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
const dm = (re: RegExp) => chats.some(c => re.test(c) && /DM:/.test(c));

describe('Level 6 conjuration', () => {
  beforeAll(async () => {
    await bootFixture('level6-conjuration');
    await setLevel(11);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  const spirit = () => dungeon.entities.find(e => e.name === 'Conjure Fey');

  check('Conjure Fey: a fey spirit appears and makes her melee spell attack on a creature within 5 ft — 3d12 + her modifier Psychic and Frightened; a Bonus Action teleports it 30 ft to strike again', async () => {
    await resetSlots(); dungeon.entities = []; dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 12, gy: 8 } }); startRound(f);
    await withDice(0.9, () => castAt('Conjure Fey', [], 6, { originGx: 7, originGy: 5 })); // d20 19, d12 11
    const sheet = (await getCharacter(SLUG, ARIA))!;
    const mod = Math.floor((sheet.stats.int - 10) / 2);
    assert.strictEqual(hpOf(f, 'z1'), 100 - 33 - mod);
    assert.ok(conditionsOf(f, 'z1').includes('Frightened'), 'Frightened');
    assert.strictEqual((await concentrationOf())?.spellName, 'Conjure Fey');
    f.aria.refillResources();
    aria.emit('combat:hazard:move', { hazardId: spirit()!.id, gx: 11, gy: 8 }); await withDice(0.9, () => sleep(1200));
    assert.ok(hpOf(f, 'z2') < 100, 'teleported and struck');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!spirit());
    f.teardown();
  });

  check('Heroes’ Feast: out of a fight, up to twelve who eat gain 2d10 Hit Point maximum (and HP) for a day, Resistance to Poison and immunity to Frightened and Poisoned', async () => {
    await resetSlots();
    const before = (await getCharacter(SLUG, BEX))!;
    await withDice(0, () => castAt("Heroes' Feast", [ARIA, BEX], 6)); // 2d10 at 1s
    const after = (await getCharacter(SLUG, BEX))!;
    assert.ok((after.maxHp ?? 0) - (before.maxHp ?? 0) === 2 || (after.hpBoosts ?? []).some(b => b.amount === 2), 'its maximum up 2: ' + JSON.stringify(after.hpBoosts));
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    assert.ok(getStateEngine(SLUG).hasHookFromSource(BEX, "Heroes' Feast"), 'its hooks on');
    await applyCondition(SLUG, BEX, 'Frightened', 'z1');
    assert.ok(!(await hasCondition(BEX, 'Frightened')), 'no fear');
    const hp = f.bex!.currentHp;
    await dealDamage(SLUG, 'z1', 'Venom', f.bex!, 10, 'Poison');
    assert.strictEqual(hp - f.bex!.currentHp, 5, 'Poison halved');
    f.bex!.currentHp = 40;
    f.teardown();
  });

  check('Wall of Thorns: a 60-ft line — creatures in it save (Dex), 7d8, half on a success; it blocks sight, costs 4 ft per foot to cross, and a turn ending in it is the save again', async () => {
    await resetSlots(); dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Wall of Thorns', ['z1'], 6, { originGx: 6, originGy: 2, aimGx: 6, aimGy: 9 })); // 7d8 at 1s
    assert.strictEqual(hpOf(f, 'z1'), 93);
    const thorns = (dungeon.hazardCells ?? []).filter(h => h.spell?.name === 'Wall of Thorns');
    assert.ok(thorns.some(h => h.obscures) && thorns.some(h => h.multiplier === 4), 'blocks sight; ×4 to cross');
    f.z.z1!.refillResources();
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z1!));
    assert.strictEqual(hpOf(f, 'z1'), 86, 'ending its turn there');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!(dungeon.hazardCells ?? []).some(h => h.spell?.name === 'Wall of Thorns'));
    f.teardown();
  });

  for (const [spell, ask, re] of [
    ["Drawmij's Instant Summons", 'my grandfather’s compass', /grandfather.s compass/],
    ['Planar Ally', 'a servant of the Dawnfather, to guard the gate', /servant of the Dawnfather/],
    ['Transport via Plants', 'the great willow in Thornwood', /great willow in Thornwood/],
    ['Word of Recall', 'the party, back to the abbey', /back to the abbey/],
  ] as const) {
    check(`${spell}: the DM is told what she asks`, async () => {
      await resetSlots(); chats.length = 0;
      await castAt(spell, [], 6, { question: ask });
      assert.ok(dm(re), chats.join(' | '));
    });
  }
});
