import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { checkMovementTriggers, walkParticipant } from '@/combat/runtime/movement.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { advanceClock } from '@/effects.ts';
import { registerSpellHooks } from '@/combat/stateEngine/registerSpellHooks.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { SLUG, blocked, bootFixture, chats, castAt, check, concentrationOf, creatureAttack, dungeon, fight, hasCondition, idOf, hpOf, resetSlots, setLevel, shutdownFixture, sleep, startRound, swings, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
const DEG = 'Dispel Evil and Good';
const slot5 = async () => (await getCharacter(SLUG, ARIA))?.spellSlotsUsed?.[4] ?? 0;
const cheb = (a: { gx: number; gy: number }, b: { gx: number; gy: number }) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));

describe('Level 5 abjuration', () => {
  beforeAll(async () => {
    await bootFixture('level5-abjuration');
    await setLevel(9);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Antilife Shell: a 10-ft Emanation no living creature can walk into — Constructs and Undead pass; it moves with her and ends if she pushes it over a creature', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 9, gy: 5 }, z2: { gx: 9, gy: 7 } }, false, {}, { types: { z1: 'Beast', z2: 'Undead' } }); startRound(f);
    await castAt('Antilife Shell', [ARIA], 5);
    assert.strictEqual((await concentrationOf())?.spellName, 'Antilife Shell');
    const aria = dungeon.positions!.Aria!;
    const beast = await walkParticipant(SLUG, f.z.z1!, { gx: 9, gy: 5 }, 'approach', aria, 60, 5, []);
    assert.ok(beast.gx < 9 && cheb(beast, aria) > 2, `the Beast comes up to the edge and stops (${beast.gx},${beast.gy})`);
    const undead = await walkParticipant(SLUG, f.z.z2!, { gx: 9, gy: 7 }, 'approach', aria, 60, 5, []);
    assert.ok(cheb(undead, aria) <= 1, `the Undead walks right up (${undead.gx},${undead.gy})`);
    dungeon.positions!.z1 = beast; dungeon.positions!.z2 = { gx: 9, gy: 9 };
    // She steps one cell away from the Beast: the shell goes with her, nobody crosses it.
    dungeon.positions!.Aria = { gx: aria.gx - 1, gy: aria.gy };
    await checkMovementTriggers(SLUG, ARIA, aria.gx, aria.gy, aria.gx - 1, aria.gy);
    assert.strictEqual(dungeon.entities.find(e => e.name === 'Antilife Shell')?.x, aria.gx - 1, 'it follows her');
    assert.strictEqual((await concentrationOf())?.spellName, 'Antilife Shell', 'still up');
    // Then she walks at the Beast, pushing the barrier over it: the spell ends.
    dungeon.positions!.Aria = { gx: beast.gx - 2, gy: beast.gy };
    await checkMovementTriggers(SLUG, ARIA, aria.gx - 1, aria.gy, beast.gx - 2, beast.gy);
    assert.ok(!(await concentrationOf()), 'over');
    assert.ok(!dungeon.entities.some(e => e.name === 'Antilife Shell'), 'the shell is gone');
    f.teardown();
  });

  check('Antilife Shell: breaking concentration takes the barrier down — the Beast walks in', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 9, gy: 5 } }, false, {}, { types: { z1: 'Beast' } }); startRound(f);
    await castAt('Antilife Shell', [ARIA], 5);
    await breakConcentration(SLUG, ARIA);
    assert.ok(!dungeon.entities.some(e => e.name === 'Antilife Shell'));
    const aria = dungeon.positions!.Aria!;
    const beast = await walkParticipant(SLUG, f.z.z1!, { gx: 9, gy: 5 }, 'approach', aria, 60, 5, []);
    assert.ok(cheb(beast, aria) <= 1, `no barrier (${beast.gx},${beast.gy})`);
    f.teardown();
  });

  check('Dispel Evil and Good: Celestials, Elementals, Fey, Fiends and Undead attack her with Disadvantage while she concentrates; others don’t', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } }, false, {}, { types: { z1: 'Fiend', z2: 'Humanoid' } }); startRound(f);
    await castAt(DEG, [ARIA], 5, { chosenMode: 'Ward' });
    assert.strictEqual((await concentrationOf())?.spellName, DEG);
    const bolt = { name: 'Bolt', bonus: 5, damage: '1d4', range: 60 };
    await withDice(0.5, () => creatureAttack(f, 'z1', bolt)); await sleep(300);
    assert.strictEqual(swings.at(-1)?.breakdown.mode, 'disadvantage', 'a Fiend');
    await withDice(0.5, () => creatureAttack(f, 'z2', bolt)); await sleep(300);
    assert.strictEqual(swings.at(-1)?.breakdown.mode, 'normal', 'a Humanoid');
    f.aria.currentHp = 40;
    f.teardown();
  });

  check('Dispel Evil and Good (Dismissal): with the spell up, no slot — a Fiend within 5 ft fails its Cha save and is sent home, out of the fight; the spell ends', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 }, z3: { gx: 9, gy: 5 } }, false, {}, { types: { z1: 'Fiend', z2: 'Humanoid', z3: 'Fiend' } }); startRound(f);
    blocked.length = 0;
    await castAt(DEG, ['z1'], 5, { chosenMode: 'Dismissal' });
    assert.match(blocked.at(-1) ?? '', /already up/, 'not held yet');
    assert.strictEqual(await slot5(), 0);
    f.aria.refillResources();
    await castAt(DEG, [ARIA], 5, { chosenMode: 'Ward' });
    assert.strictEqual(await slot5(), 1);
    f.aria.refillResources();
    await castAt(DEG, ['z2'], 5, { chosenMode: 'Dismissal' });
    assert.match(blocked.at(-1) ?? '', /isn't a/, 'a Humanoid');
    f.aria.refillResources();
    await castAt(DEG, ['z3'], 5, { chosenMode: 'Dismissal' });
    assert.match(blocked.at(-1) ?? '', /within 5 ft/, 'out of reach');
    f.aria.refillResources();
    await withDice(0, () => castAt(DEG, ['z1'], 5, { chosenMode: 'Dismissal' }));
    assert.ok(!f.enc.findParticipant('z1'), 'gone from the fight');
    assert.strictEqual(dungeon.positions!.z1, undefined, 'and the map');
    assert.strictEqual(await slot5(), 1, 'no second slot');
    assert.ok(!(await concentrationOf()), 'the spell is over');
    f.teardown();
  });

  check('Dispel Evil and Good (Dismissal): a made save keeps the creature here, and the spell still ends', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 9, gy: 6 } }, false, {}, { types: { z1: 'Undead' } }); startRound(f);
    await castAt(DEG, [ARIA], 5, { chosenMode: 'Ward' });
    f.aria.refillResources();
    await withDice(0.999, () => castAt(DEG, ['z1'], 5, { chosenMode: 'Dismissal' }));
    assert.ok(f.enc.findParticipant('z1'), 'still here');
    assert.ok(!(await concentrationOf()), 'the spell is over');
    f.teardown();
  });

  check('Dispel Evil and Good (Break Enchantment): with the spell up, the ally she touches is no longer Charmed or Frightened; the spell ends', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 9, gy: 5 } }, true, {}, { types: { z1: 'Fey' } }); startRound(f);
    await castAt(DEG, [ARIA], 5, { chosenMode: 'Ward' });
    await applyCondition(SLUG, BEX, 'Charmed', 'z1');
    await applyCondition(SLUG, BEX, 'Frightened', 'z1');
    f.aria.refillResources();
    await castAt(DEG, [BEX], 5, { chosenMode: 'Break Enchantment' });
    assert.ok(!(await hasCondition(BEX, 'Charmed')) && !(await hasCondition(BEX, 'Frightened')), 'freed');
    assert.ok(!(await concentrationOf()), 'the spell is over');
    assert.strictEqual(await slot5(), 1, 'no second slot');
    f.teardown();
  });

  check('Greater Restoration (Exhaustion): one level of Exhaustion goes from the creature touched; with none it is refused before the slot', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await updateCharacter(SLUG, BEX, c => ({ ...c, exhaustion: 2 }));
    await castAt('Greater Restoration', [BEX], 5, { chosenMode: 'Exhaustion' });
    assert.strictEqual((await getCharacter(SLUG, BEX))?.exhaustion, 1, 'one level');
    assert.strictEqual(await slot5(), 1);
    await resetSlots(); f.aria.refillResources(); blocked.length = 0;
    await updateCharacter(SLUG, BEX, c => ({ ...c, exhaustion: 0 }));
    await castAt('Greater Restoration', [BEX], 5, { chosenMode: 'Exhaustion' });
    assert.match(blocked.at(-1) ?? '', /Exhaustion/, 'nothing to ease');
    assert.strictEqual(await slot5(), 0);
    f.teardown();
  });

  check('Greater Restoration (Charmed or Petrified): it ends one of them on the creature touched', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await applyCondition(SLUG, BEX, 'Petrified', 'z1');
    await castAt('Greater Restoration', [BEX], 5, { chosenMode: 'Charmed or Petrified' });
    assert.ok(!(await hasCondition(BEX, 'Petrified')), 'flesh again');
    f.teardown();
  });

  check('Greater Restoration (Curse): a curse on the creature touched is lifted', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await registerSpellHooks(getStateEngine(SLUG), [{ type: 'abilityCheckMode', checkAbility: 'str', duration: { until: 'rounds', rounds: 600 } }], 'Hex', { ownerId: BEX, casterId: 'z1', casterLevel: 5, slotLevel: 1, currentRound: 1 });
    await castAt('Greater Restoration', [BEX], 5, { chosenMode: 'Curse' });
    assert.ok(!getStateEngine(SLUG).hasHookFromSource(BEX, 'Hex'), 'the Hex is lifted');
    f.teardown();
  });

  check('Greater Restoration (ability score or HP maximum): the DM is told what is restored', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Greater Restoration', [BEX], 5, { chosenMode: 'Ability score or Hit Point maximum', question: 'the Strength the shadow drained' });
    assert.ok(chats.some(c => /the Strength the shadow drained/.test(c) && /DM:/.test(c)), chats.join(' | '));
  });

  check('Hallow: out of a fight, a 60-ft ward on the point touched — Aberrations, Celestials, Elementals, Fey, Fiends and Undead can’t walk in, nor Frighten those inside; it lasts until dispelled; the DM hears the extra effect', async () => {
    await resetSlots(); dungeon.entities = []; chats.length = 0;
    await castAt('Hallow', [], 5, { originGx: 0, originGy: 0, question: 'Courage, for the villagers' });
    const ward = dungeon.entities.find(e => e.name === 'Hallow');
    assert.ok(ward?.ward, 'a ward on the map');
    assert.strictEqual(ward!.expiresAtSecs, undefined, 'until dispelled');
    assert.ok(chats.some(c => /Courage, for the villagers/.test(c) && /DM:/.test(c)), chats.join(' | '));
    await advanceClock(SLUG, 3 * 86400);
    assert.ok(dungeon.entities.some(e => e.name === 'Hallow'), 'still there days later');
    const f = fight({ z1: { gx: 13, gy: 9 }, z2: { gx: 13, gy: 8 } }, false, {}, { types: { z1: 'Undead', z2: 'Beast' } }); startRound(f);
    const aria = dungeon.positions!.Aria!;
    const undead = await walkParticipant(SLUG, f.z.z1!, { gx: 13, gy: 9 }, 'approach', aria, 60, 5, []);
    assert.ok(Math.hypot(undead.gx, undead.gy) * 5 > 60, `the Undead stops at the edge (${undead.gx},${undead.gy})`);
    const beast = await walkParticipant(SLUG, f.z.z2!, { gx: 13, gy: 8 }, 'approach', aria, 60, 5, []);
    assert.ok(Math.hypot(beast.gx, beast.gy) * 5 <= 60, `a Beast walks in (${beast.gx},${beast.gy})`);
    await applyCondition(SLUG, ARIA, 'Frightened', 'z1');
    assert.ok(!(await hasCondition(ARIA, 'Frightened')), 'no Frightened from the Undead');
    const bolt = { name: 'Bolt', bonus: 5, damage: '1d4', range: 60 };
    await withDice(0.5, () => creatureAttack(f, 'z1', bolt)); await sleep(300);
    assert.strictEqual(swings.at(-1)?.breakdown.mode, 'normal', 'no Disadvantage (that is Magic Circle’s)');
    f.aria.currentHp = 40;
    f.teardown();
    dungeon.entities = [];
  });

  check('Hallow: a day-long casting — refused in a fight', async () => {
    await resetSlots(); blocked.length = 0;
    const f = fight({ z1: { gx: 13, gy: 9 } }); startRound(f);
    await castAt('Hallow', [], 5, { originGx: 0, originGy: 0, question: 'Courage' });
    assert.strictEqual(await slot5(), 0);
    assert.ok(!dungeon.entities.some(e => e.name === 'Hallow'));
    f.teardown();
  });

  check('Mass Cure Wounds: up to six creatures in a 30-ft sphere regain 5d8 + her modifier — a seventh picked gets nothing', async () => {
    await resetSlots();
    const ids = ['z1', 'z2', 'z3', 'z4', 'z5'];
    const at = [{ gx: 5, gy: 8 }, { gx: 6, gy: 8 }, { gx: 7, gy: 8 }, { gx: 8, gy: 8 }, { gx: 6, gy: 7 }];
    const f = fight({ ...Object.fromEntries(ids.map((id, i) => [id, at[i]!])) }, true); startRound(f);
    f.bex!.currentHp = 10; f.aria.currentHp = 10;
    for (const id of ids) f.z[id]!.creature!.currentHp = 50;
    await withDice(0.5, () => castAt('Mass Cure Wounds', [ARIA, BEX, ...ids], 5, { originGx: 4, originGy: 6 })); // 5d8 (5s) + Int 3
    assert.deepStrictEqual([f.aria.currentHp, f.bex!.currentHp], [38, 38]);
    assert.deepStrictEqual(ids.map(id => hpOf(f, id)), [78, 78, 78, 78, 50], 'only six');
    f.aria.currentHp = 40; f.bex!.currentHp = 40;
    f.teardown();
  });

  check('Mass Cure Wounds: one more d8 per slot level above 5th', async () => {
    await resetSlots(); await setLevel(11);
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    f.bex!.currentHp = 1;
    await withDice(0.5, () => castAt('Mass Cure Wounds', [BEX], 6, { originGx: 2, originGy: 6 }));
    assert.strictEqual(f.bex!.currentHp, 1 + 30 + 3, '6d8 (5s) + Int 3');
    f.bex!.currentHp = 40; await setLevel(9);
    f.teardown();
  });

  check('Planar Binding: an hour’s casting, so not in a fight; out of one the DM is told the creature, its Cha save at her DC, and how long it serves by slot', async () => {
    await resetSlots(); blocked.length = 0;
    const f = fight({ z1: { gx: 9, gy: 5 } }, false, {}, { types: { z1: 'Fiend' } }); startRound(f);
    await castAt('Planar Binding', ['z1'], 5, { question: 'the bearded devil in the circle: guard the vault' });
    assert.strictEqual(await slot5(), 0, 'refused in a fight');
    f.teardown();
    await resetSlots(); chats.length = 0;
    await castAt('Planar Binding', [], 5, { question: 'the bearded devil in the circle: guard the vault' });
    assert.ok(chats.some(c => /bearded devil in the circle/.test(c) && /DM:/.test(c) && /DC \d+/.test(c) && /24 hours/.test(c)), chats.join(' | '));
  });
});
