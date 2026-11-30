import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter } from '@/storage.ts';
import { advanceClock } from '@/effects.ts';
import { getStateEngine } from '@/state.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { applyElevationChange } from '@/combat/runtime/movement.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { acEffectsOf } from '@/combat/acEffects.ts';
import { isVanished } from '@/combat/runtime/vanish.ts';
import { SLUG, chats, clearWall, dungeon, withWall, attackAt, blocked, bootFixture, castAt, check, concentrationOf, endTurn, fight, hasCondition, idOf, resetSlots, setLevel, shutdownFixture, slotsUsed, speedOf, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria'), BEX = idOf('Bex');
const saveMode = async (id: string, a: 'str' | 'dex' | 'con' | 'wis') => (await rollSavingThrow(SLUG, id, a, 10)).breakdown?.mode;

describe('Level 3 transmutation', () => {
  beforeAll(async () => {
    await bootFixture('level3-transmutation');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Fly: the willing creature touched can fly while she concentrates; one more per slot level above 3rd; when it ends, one still aloft falls', async () => {
    await resetSlots(); await setLevel(7);
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await castAt('Fly', [ARIA, BEX], 4);
    assert.ok(await hasCondition(ARIA, 'Flying') && await hasCondition(BEX, 'Flying'), 'two creatures from a 4th-level slot');
    await applyElevationChange(SLUG, BEX, 30);
    assert.strictEqual(f.bex!.elevationFt, 30);
    await withDice(0.5, () => breakConcentration(SLUG, ARIA));
    assert.ok(!(await hasCondition(BEX, 'Flying')));
    assert.strictEqual(f.bex!.elevationFt, 0, 'it falls');
    assert.ok(f.bex!.currentHp < 40, 'and takes the fall');
    f.bex!.currentHp = 40; await setLevel(5);
    f.teardown();
  });

  check('Haste: the willing creature has double Speed, +2 AC, Advantage on Dex saves and an extra action each turn while she concentrates', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await castAt('Haste', [BEX], 3);
    assert.strictEqual(await speedOf(BEX), 60);
    assert.ok(acEffectsOf(getStateEngine(SLUG), BEX).some(e => e.source === 'Haste' && e.add === 2), '+2 AC');
    assert.strictEqual(await saveMode(BEX, 'dex'), 'advantage');
    assert.strictEqual(await saveMode(BEX, 'wis'), 'normal');
    const bex = f.bex!; bex.refillResources();
    await getStateEngine(SLUG).trigger('beforeTurn', { participantId: BEX, participantName: 'Bex', isPlayer: true, round: 2 });
    assert.strictEqual(bex.actionsRemaining, 2, 'the extra action');
    f.teardown();
  });

  check('Haste: when it ends, a wave of lethargy — Incapacitated and Speed 0 until the end of its next turn', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }, true); startRound(f);
    await castAt('Haste', [BEX], 3);
    await breakConcentration(SLUG, ARIA);
    assert.ok(await hasCondition(BEX, 'Incapacitated'), 'Incapacitated');
    assert.strictEqual(await speedOf(BEX), 0);
    await endTurn(BEX, 2, true);
    assert.ok(!(await hasCondition(BEX, 'Incapacitated')), 'over at the end of its next turn');
    assert.strictEqual(await speedOf(BEX), 30);
    f.teardown();
  });

  check('Gaseous Form: a misty cloud — Fly 10 only, Resistance to Bludgeoning/Piercing/Slashing, no Prone, Advantage on Str/Dex/Con saves, and no attacks or spells', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Gaseous Form', [ARIA], 3);
    assert.strictEqual((await concentrationOf())?.spellName, 'Gaseous Form');
    assert.strictEqual(await speedOf(ARIA), 10, 'Fly Speed 10');
    assert.ok(await hasCondition(ARIA, 'Flying'));
    const before = f.aria.currentHp;
    await withDice(0.999, () => dealDamage(SLUG, 'z1', 'Slam', f.aria, 10, 'Bludgeoning')); // her Concentration save holds
    assert.strictEqual(before - f.aria.currentHp, 5, 'Bludgeoning halved');
    assert.ok(!(await hasCondition(ARIA, 'Prone')), 'not Prone before: ' + JSON.stringify((await getCharacter(SLUG, ARIA))!.conditions));
    await applyCondition(SLUG, ARIA, 'Prone', 'z1');
    assert.ok(!(await hasCondition(ARIA, 'Prone')), 'no Prone');
    assert.deepStrictEqual([await saveMode(ARIA, 'str'), await saveMode(ARIA, 'dex'), await saveMode(ARIA, 'con'), await saveMode(ARIA, 'wis')], ['advantage', 'advantage', 'advantage', 'normal']);
    f.aria.refillResources(); blocked.length = 0;
    await attackAt('Fire Bolt', ['z1'], 0);
    assert.match(blocked.at(-1) ?? '', /Gaseous Form/);
    f.aria.currentHp = 40;
    await breakConcentration(SLUG, ARIA);
    assert.ok(!(await hasCondition(ARIA, 'Flying')), 'back to herself');
    f.teardown();
  });
  check('Meld into Stone: beside a stone wall she steps into it — off the map, hidden, out of reach; with no stone to touch it is refused; out of a fight the DM is told', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    blocked.length = 0;
    await castAt('Meld into Stone', [ARIA], 3);
    assert.match(blocked.at(-1) ?? '', /stone/i, 'open floor all round: nothing to meld into');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    withWall([[1, 5]]);
    f.aria.refillResources();
    await castAt('Meld into Stone', [ARIA], 3);
    clearWall([[1, 5]]);
    assert.ok(isVanished(SLUG, ARIA), 'inside the stone');
    assert.strictEqual(dungeon.positions!.Aria, undefined);
    f.teardown();
    await resetSlots(); chats.length = 0;
    withWall([[1, 5]]);
    await castAt('Meld into Stone', [ARIA], 3);
    clearWall([[1, 5]]);
    assert.ok(chats.some(c => /Meld into Stone/.test(c) && /DM:/.test(c)), chats.join(' | '));
  });

  check('Plant Growth (Overgrowth): the plants in a 100 ft radius grow thick — every foot costs 4; Enrichment is the DM’s', async () => {
    await resetSlots(); dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Plant Growth', [], 3, { originGx: 8.5, originGy: 5.5, chosenMode: 'Overgrowth' });
    assert.ok((dungeon.hazardCells ?? []).some(h => h.gx === 8 && h.gy === 5 && h.multiplier === 4), '×4 movement');
    assert.ok((dungeon.hazardCells ?? []).some(h => h.gx === 0 && h.gy === 0 && h.multiplier === 4), 'all the way out (100 ft)');
    f.teardown();
    await resetSlots(); chats.length = 0;
    await castAt('Plant Growth', [], 3, { chosenMode: 'Enrichment' });
    assert.ok(chats.some(c => /Plant Growth/.test(c) && /365 days/.test(c)), chats.join(' | '));
  });

  check('Slow: up to six creatures in a 40 ft cube, each a Wis save or slowed — half Speed, -2 AC and Dex saves, no Reactions, action or Bonus Action; it repeats the save at the end of each turn', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 9, gy: 6 } }); startRound(f);
    await withDice(0, () => castAt('Slow', ['z1', 'z2'], 3, { originGx: 8.5, originGy: 5.5 }));
    const engine = getStateEngine(SLUG);
    assert.strictEqual(await speedOf('z1'), 15, 'half Speed');
    assert.ok(engine.getHooksOwnedBy('z1', 'acModifier').some(h => h.source === 'Slow'), '-2 AC');
    const dexSave = await withDice(0.5, () => rollSavingThrow(SLUG, 'z1', 'dex', 10));
    const wisSave = await withDice(0.5, () => rollSavingThrow(SLUG, 'z1', 'wis', 10));
    assert.strictEqual(dexSave.total - wisSave.total, -2, 'Dex saves at -2 (its Dex and Wis are the same score)');
    assert.ok(engine.hasHookOwnedBy('z1', 'reactionLock'), 'no Reactions');
    assert.ok(engine.hasHookOwnedBy('z1', 'linkedActionEconomy'), 'action or Bonus Action');
    await withDice(0.999, () => endTurn('z1', 2));
    assert.ok(!engine.hasHookFromSource('z1', 'Slow'), 'a made save at the end of its turn ends it');
    assert.ok(engine.hasHookFromSource('z2', 'Slow'), 'not for the other');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
  check('Slow: a seventh creature picked in the cube isn’t slowed — six at most', async () => {
    await resetSlots();
    const ids = ['z1', 'z2', 'z3', 'z4', 'z5', 'z6', 'z7'];
    const f = fight(Object.fromEntries(ids.map((id, i) => [id, { gx: 6 + (i % 4), gy: 4 + Math.floor(i / 4) }]))); startRound(f);
    await withDice(0, () => castAt('Slow', ids, 3, { originGx: 7.5, originGy: 4.5 }));
    const engine = getStateEngine(SLUG);
    assert.deepStrictEqual(ids.map(id => engine.hasHookFromSource(id, 'Slow')), [true, true, true, true, true, true, false]);
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });
  const lasting = async (id: string, spell: string) => ((await getCharacter(SLUG, id))!.activePotions ?? []).filter(p => p.name === spell).flatMap(p => p.design.parts.map(x => x.kind));

  check('Speak with Plants: she questions the plants (the DM answers what they saw in the last day), or turns their Difficult Terrain to ordinary ground and back', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Speak with Plants', [], 3, { chosenMode: 'Ask the plants', question: 'who came through here last night?' });
    assert.ok(chats.some(c => /who came through here last night/.test(c) && /DM:/.test(c)), chats.join(' | '));
    await resetSlots();
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    dungeon.hazardCells = [{ gx: 3, gy: 5, multiplier: 2, expiresOnRound: 99, fightId: f.enc.id }];
    await castAt('Speak with Plants', [], 3, { chosenMode: 'Clear plant terrain', originGx: 2.5, originGy: 5.5 });
    assert.ok(!(dungeon.hazardCells ?? []).some(h => h.gx === 3 && h.gy === 5 && h.multiplier), 'the undergrowth parts');
    f.aria.refillResources(); await resetSlots();
    await castAt('Speak with Plants', [], 3, { chosenMode: 'Make plant terrain', originGx: 2.5, originGy: 5.5 });
    assert.ok((dungeon.hazardCells ?? []).some(h => h.gx === 4 && h.gy === 5 && h.multiplier === 2), 'and closes again');
    f.teardown();
  });

  check('Water Breathing: up to ten willing creatures breathe underwater for 24 hours', async () => {
    await resetSlots();
    await castAt('Water Breathing', [ARIA, BEX], 3);
    assert.deepStrictEqual(await lasting(ARIA, 'Water Breathing'), ['waterBreathing']);
    assert.deepStrictEqual(await lasting(BEX, 'Water Breathing'), ['waterBreathing']);
    await advanceClock(SLUG, 24 * 3600 + 1);
    assert.deepStrictEqual(await lasting(BEX, 'Water Breathing'), [], 'gone after 24 hours');
  });

  check('Water Walk: up to ten willing creatures walk on liquid as on ground for an hour (told to the narrator)', async () => {
    await resetSlots();
    await castAt('Water Walk', [ARIA, BEX], 3);
    assert.deepStrictEqual(await lasting(BEX, 'Water Walk'), ['narrative']);
    await advanceClock(SLUG, 3600 + 1);
    assert.deepStrictEqual(await lasting(BEX, 'Water Walk'), []);
  });
});
