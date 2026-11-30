import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { getCharacter } from '@/storage.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { advanceClock } from '@/effects.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { SLUG, blocked, chats, hasCondition, speedOf, beginTurn, bootFixture, castAt, check, concentrationOf, dungeon, fight, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria'), BEX = idOf('Bex');

describe('Level 4 abjuration', () => {
  beforeAll(async () => {
    await bootFixture('level4-abjuration');
    await setLevel(7);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Aura of Life: she and allies within 30 ft have Resistance to Necrotic while she concentrates; one beyond it does not', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await castAt('Aura of Life', [], 4);
    assert.strictEqual((await concentrationOf())?.spellName, 'Aura of Life');
    assert.strictEqual((await getCharacter(SLUG, ARIA))!.spellSlotsUsed?.[3], 1, 'a 4th-level slot');
    f.bex!.currentHp = 40;
    await dealDamage(SLUG, 'z1', 'Withering', f.bex!, 10, 'Necrotic');
    assert.strictEqual(f.bex!.currentHp, 35, 'halved beside her');
    await dealDamage(SLUG, 'z1', 'Withering', f.aria, 10, 'Necrotic');
    assert.strictEqual(f.aria.currentHp, 35, 'her too');
    dungeon.positions!.Bex = { gx: 11, gy: 6 }; // 45 ft away
    await dealDamage(SLUG, 'z1', 'Withering', f.bex!, 10, 'Necrotic');
    assert.strictEqual(f.bex!.currentHp, 25, 'out of the aura');
    f.aria.currentHp = 40; f.bex!.currentHp = 40;
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Aura of Life: an ally at 0 Hit Points who starts its turn in the aura regains 1 Hit Point', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await castAt('Aura of Life', [], 4);
    f.bex!.currentHp = 0;
    await beginTurn(BEX, 2, true);
    assert.strictEqual(f.bex!.currentHp, 1);
    f.bex!.currentHp = 40;
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Death Ward: the first time the creature would drop to 0 Hit Points it drops to 1 instead, and the ward ends; it lasts 8 hours', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await castAt('Death Ward', [BEX], 4);
    f.bex!.currentHp = 40;
    await dealDamage(SLUG, 'z1', 'Maul', f.bex!, 100, 'Bludgeoning');
    assert.strictEqual(f.bex!.currentHp, 1, 'held at 1');
    assert.ok(!getStateEngine(SLUG).hasHookFromSource(BEX, 'Death Ward'), 'spent');
    await dealDamage(SLUG, 'z1', 'Maul', f.bex!, 5, 'Bludgeoning');
    assert.strictEqual(f.bex!.currentHp, 0, 'no second save');
    f.bex!.currentHp = 40; f.aria.refillResources(); await resetSlots(); // a level 7 wizard has one 4th-level slot
    await castAt('Death Ward', [BEX], 4);
    await dealDamage(SLUG, 'z1', 'Maul', f.bex!, 10, 'Bludgeoning');
    assert.strictEqual(f.bex!.currentHp, 30, 'a hit it survives anyway: untouched ward');
    assert.ok(getStateEngine(SLUG).hasHookFromSource(BEX, 'Death Ward'));
    f.teardown();
    await advanceClock(SLUG, 8 * 3600 + 1);
    assert.ok(!getStateEngine(SLUG).hasHookFromSource(BEX, 'Death Ward'), 'gone after 8 hours');
  });

  check('Banishment: one more creature per slot level above 4th', async () => {
    await resetSlots(); await setLevel(9);
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 4, gy: 6 } }); startRound(f);
    await withDice(0.05, () => castAt('Banishment', ['z1', 'z2'], 5));
    assert.ok(f.z.z1!.vanished && f.z.z2!.vanished, 'both gone');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!f.z.z1!.vanished && !f.z.z2!.vanished, 'both back');
    await setLevel(7);
    f.teardown();
  });
  check('Freedom of Movement: the willing creature can’t be Paralyzed or Restrained, spells can’t slow it, and it swims; for an hour', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await castAt('Freedom of Movement', [BEX], 4);
    await applyCondition(SLUG, BEX, 'Restrained', 'z1');
    await applyCondition(SLUG, BEX, 'Paralyzed', 'z1');
    assert.ok(!(await hasCondition(BEX, 'Restrained')) && !(await hasCondition(BEX, 'Paralyzed')));
    await registerSpellHooks(getStateEngine(SLUG), [{ type: 'speedModifier', multiplier: 0.5, duration: { until: 'rounds', rounds: 10 } }], 'Slow', { ownerId: BEX, casterId: 'z1', casterLevel: 5, slotLevel: 3, currentRound: 1 });
    assert.strictEqual(await speedOf(BEX), 30, 'Slow can’t halve it');
    assert.ok(((await getCharacter(SLUG, BEX))!.activePotions ?? []).some(p => p.name === 'Freedom of Movement' && p.design.parts.some(x => x.kind === 'movement' && x.mode === 'swim')), 'a Swim Speed');
    f.teardown();
    await advanceClock(SLUG, 3600 + 1);
    assert.ok(!getStateEngine(SLUG).hasHookFromSource(BEX, 'Freedom of Movement'), 'an hour');
  });

  check("Otiluke's Resilient Sphere: a creature that fails its Dex save is sealed in — nothing outside can harm it, it harms nothing outside, it rolls at half Speed; a willing ally makes no save", async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }, true); startRound(f);
    await withDice(0, () => castAt("Otiluke's Resilient Sphere", ['z1'], 4));
    await dealDamage(SLUG, ARIA, 'Fire Bolt', f.z.z1!, 10, 'Fire');
    assert.strictEqual(f.z.z1!.creature!.currentHp, 100, 'untouchable');
    assert.strictEqual(await speedOf('z1'), 15);
    f.aria.refillResources(); await breakConcentration(SLUG, ARIA);
    await dealDamage(SLUG, ARIA, 'Fire Bolt', f.z.z1!, 10, 'Fire');
    assert.strictEqual(f.z.z1!.creature!.currentHp, 90, 'the sphere gone');
    await resetSlots(); f.aria.refillResources(); blocked.length = 0;
    await withDice(0.999, () => castAt("Otiluke's Resilient Sphere", [BEX], 4)); // a 20 would save — an ally doesn't roll
    assert.ok(getStateEngine(SLUG).hasHookFromSource(BEX, "Otiluke's Resilient Sphere"), 'Bex is in it');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check("Mordenkainen's Private Sanctum: a warded cube — creatures in it can't be targeted by Divination spells and nothing teleports in or out; out of a fight only (10 minutes to cast)", async () => {
    await resetSlots(); dungeon.entities = []; chats.length = 0;
    dungeon.positions = { Aria: { gx: 2, gy: 5 }, Bex: { gx: 6, gy: 5 } };
    await castAt("Mordenkainen's Private Sanctum", [], 4, { originGx: 6.5, originGy: 5.5 });
    assert.ok(dungeon.entities.some(e => e.name === "Mordenkainen's Private Sanctum"));
    assert.ok(chats.some(c => /Private Sanctum/.test(c) && /DM:/.test(c)));
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    dungeon.positions!.Bex = { gx: 6, gy: 5 }; dungeon.positions!.Aria = { gx: 2, gy: 5 };
    blocked.length = 0;
    await castAt("Hunter's Mark", [BEX], 1);
    assert.match(blocked.at(-1) ?? '', /Divination/, 'inside: no Divination at it');
    f.aria.refillResources(); blocked.length = 0;
    await castAt('Misty Step', [], 2, { originGx: 6.5, originGy: 6.5 });
    assert.match(blocked.at(-1) ?? '', /teleport/i, 'no teleporting in');
    f.teardown();
  });
});
