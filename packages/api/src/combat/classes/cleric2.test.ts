// Cleric level 2 — Channel Divinity: Divine Spark (harm or heal) and Turn Undead (combat), on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/classes/cleric2.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, Spell } from 'shared';
import { FEATURE_SPELLS, applyResourceRestRegain } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { Round } from '@/domain/encounter.ts';
import { runManoeuvres } from '@/combat/tactics/executionLoop.ts';
import { runCombatCommands } from '@/socketHandlers/chat.ts';
import { SLUG, aria, beginTurn, bootFixture, cellDist, check, conditionsOf, dungeon, fight, hpOf, idOf, shutdownFixture, sleep, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
const blocked: string[] = [];
const asCleric = (level: number, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Cleric', level, classes: [{ class: 'Cleric', level }], proficiencyBonus: level >= 5 ? 3 : 2,
  stats: { ...c.stats, wis: 16, int: 10 }, resourceUses: {}, conditions: [], spellSlotsUsed: [], ...extra,
}));
const char = async () => (await getCharacter(SLUG, ARIA))!;
const spark = async (c: Character, name = 'Divine Spark'): Promise<Spell> => FEATURE_SPELLS[name]!.build(c)!;
const castFeature = async (spell: Spell, targetIds: string[], extra: Record<string, unknown> = {}) => {
  aria.emit('combat:spell:cast', { casterId: ARIA, casterName: 'Aria', spell, slotLevel: 0, targetIds, ...extra });
  await sleep(1500 + 400 * targetIds.length);
};
const poolLeft = async () => (await char()).resourceUses?.['channelDivinityCleric'];
function onMyTurn(f: ReturnType<typeof fight>) {
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return round;
}

describe('Cleric 2', () => {
  beforeAll(async () => {
    await bootFixture('cleric2');
    aria.on('combat:attack:blocked', ({ reason }: { reason: string }) => blocked.push(reason));
  });
  afterAll(shutdownFixture);

  // ── Divine Spark ──
  check('Divine Spark: 1d8 + Wis Necrotic on a failed Con save, spends Channel Divinity and the action, no slot', async () => {
    await asCleric(2);
    const f = fight({ z1: { gx: 5, gy: 5 } }); onMyTurn(f);
    await withDice(0, async () => castFeature(await spark(await char()), ['z1'], { chosenDamageType: 'Necrotic' }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - (1 + 3), 'd8 of 1 + Wis 3');
    assert.strictEqual(await poolLeft(), 1, 'one of two uses spent');
    assert.strictEqual(f.aria.actionsRemaining, 0, 'a Magic action');
    assert.deepStrictEqual((await char()).spellSlotsUsed ?? [], [], 'no slot');
    f.teardown();
  });

  check('Divine Spark: half (rounded down) on a successful save; damage type is Necrotic or Radiant, never anything else', async () => {
    await asCleric(2);
    const f = fight({ z1: { gx: 5, gy: 5 } }); onMyTurn(f);
    const types: string[] = [];
    const engine = getStateEngine(SLUG);
    const trigger = engine.trigger.bind(engine);
    engine.trigger = (async (name: string, ctx: Record<string, unknown>) => {
      if (name === 'beforeDamage' && ctx.targetId === 'z1') types.push(String(ctx.damageType));
      return trigger(name as never, ctx as never);
    }) as typeof engine.trigger;
    try { await withDice(0.999, async () => castFeature(await spark(await char()), ['z1'], { chosenDamageType: 'Fire' })); }
    finally { engine.trigger = trigger; }
    assert.strictEqual(hpOf(f, 'z1'), 100 - Math.floor((8 + 3) / 2), 'a 20 saves (Con 1 vs DC 13): half of 11');
    assert.deepStrictEqual(types, ['Radiant'], 'an off-list pick falls back to Radiant');
    f.teardown();
  });

  check('Divine Spark: Heal restores 1d8 + Wis to another creature; it can\'t target the Cleric herself', async () => {
    await asCleric(2);
    const f = fight({ z1: { gx: 8, gy: 5 } }, true); onMyTurn(f);
    f.bex!.currentHp = 10;
    await withDice(0.999, async () => castFeature(await spark(await char(), 'Divine Spark: Heal'), [BEX]));
    assert.strictEqual(f.bex!.currentHp, 10 + 8 + 3);
    f.aria.refillResources();
    f.aria.currentHp = 10;
    blocked.length = 0;
    await castFeature(await spark(await char(), 'Divine Spark: Heal'), [ARIA]);
    assert.strictEqual(f.aria.currentHp, 10, 'not on herself');
    await castFeature(await spark(await char()), [ARIA]);
    assert.strictEqual(f.aria.currentHp, 10, 'nor the harming half');
    f.teardown();
  });

  check('Divine Spark: refused with no uses left (nothing spent), at Cleric 1, and beyond 30 feet', async () => {
    await asCleric(2, { resourceUses: { channelDivinityCleric: 0 } });
    const f = fight({ z1: { gx: 5, gy: 5 }, far: { gx: 12, gy: 5 } }); onMyTurn(f);
    blocked.length = 0;
    await castFeature(await spark(await char()), ['z1']);
    assert.strictEqual(hpOf(f, 'z1'), 100);
    assert.match(blocked.at(-1) ?? '', /No uses of Channel Divinity left/);
    assert.strictEqual(f.aria.actionsRemaining, 1, 'the action is kept');
    await asCleric(1);
    blocked.length = 0;
    await castFeature(await spark(await char()), ['z1']);
    assert.strictEqual(hpOf(f, 'z1'), 100);
    assert.match(blocked.at(-1) ?? '', /don't have Divine Spark/);
    await asCleric(2);
    await castFeature(await spark(await char()), ['far']); // 50 ft away
    assert.strictEqual(hpOf(f, 'far'), 100, 'out of range');
    f.teardown();
  });

  check('Divine Spark: a Wizard 5 / Cleric 7 saves against Wis (not Int) and rolls 2d8 by Cleric level', async () => {
    await asCleric(12, { class: 'Wizard', classes: [{ class: 'Wizard', level: 5 }, { class: 'Cleric', level: 7 }], proficiencyBonus: 4, stats: { str: 10, dex: 10, con: 10, int: 20, wis: 16, cha: 10 } });
    const f = fight({ z1: { gx: 5, gy: 5 } }); onMyTurn(f);
    await withDice(0, async () => castFeature(await spark(await char()), ['z1']));
    assert.strictEqual(hpOf(f, 'z1'), 100 - (2 + 3), '2d8 (each 1) + Wis 3, not Int 5');
    f.teardown();
  });

  check('Divine Spark: untrained armour stops spells, not Channel Divinity', async () => {
    const plate = { id: 'plate', name: 'Plate Armor', type: 'armor', armorType: 'heavy', baseAC: 18, quantity: 1 };
    await asCleric(2, { inventory: [plate] as never, equipment: { armor: 'plate' } as never });
    const f = fight({ z1: { gx: 5, gy: 5 } }); onMyTurn(f);
    await withDice(0, async () => castFeature(await spark(await char()), ['z1']));
    assert.ok(hpOf(f, 'z1') < 100, `hit through: ${blocked.at(-1)}`);
    f.teardown();
  });

  check('Channel Divinity: two uses at Cleric 2, one back on a Short Rest, all on a Long Rest', async () => {
    await asCleric(2, { resourceUses: { channelDivinityCleric: 0 } });
    const c = await char();
    assert.strictEqual(applyResourceRestRegain(c, 'short').channelDivinityCleric, 1);
    assert.strictEqual(applyResourceRestRegain(c, 'long').channelDivinityCleric, 2);
  });

  // ── Turn Undead ──
  check('Turn Undead: a hostile Undead in 30 ft that fails is Frightened + Incapacitated; others and the far one are untouched', async () => {
    await asCleric(2);
    const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 3, gy: 6 }, far: { gx: 12, gy: 5 } }, false, {}, { types: { z1: 'Undead', z2: 'Humanoid', far: 'Undead' } }); onMyTurn(f);
    await withDice(0, async () => castFeature(await spark(await char(), 'Turn Undead'), ['z1', 'z2', 'far']));
    assert.deepStrictEqual(conditionsOf(f, 'z1').sort(), ['Frightened', 'Incapacitated']);
    assert.deepStrictEqual(conditionsOf(f, 'z2'), [], 'not Undead');
    assert.deepStrictEqual(conditionsOf(f, 'far'), [], 'beyond 30 ft');
    assert.strictEqual(await poolLeft(), 1);
    f.teardown();
  });

  check('Turn Undead: a save shrugs it off', async () => {
    await asCleric(2);
    const f = fight({ z1: { gx: 4, gy: 5 } }, false, {}, { types: { z1: 'Undead' } }); onMyTurn(f);
    f.z.z1!.creature!.stats = { ...f.z.z1!.creature!.stats, wis: 30 }; // a copy: the fixture's stat block is shared
    await withDice(0.999, async () => castFeature(await spark(await char(), 'Turn Undead'), ['z1']));
    assert.deepStrictEqual(conditionsOf(f, 'z1'), []);
    f.teardown();
  });

  check('Turn Undead: it flees on every one of its turns, and taking damage ends it', async () => {
    await asCleric(2);
    const f = fight({ z1: { gx: 4, gy: 5 } }, false, {}, { types: { z1: 'Undead' } }); onMyTurn(f);
    await withDice(0, async () => castFeature(await spark(await char(), 'Turn Undead'), ['z1']));
    const start = cellDist(dungeon.positions!.Aria!, dungeon.positions!.z1!);
    await beginTurn('z1', 1);
    const after1 = cellDist(dungeon.positions!.Aria!, dungeon.positions!.z1!);
    assert.ok(after1 > start, `fled on turn 1: ${start} → ${after1}`);
    await beginTurn('z1', 2);
    const after2 = cellDist(dungeon.positions!.Aria!, dungeon.positions!.z1!);
    assert.ok(after2 > after1 || after2 >= 6, `fled again on turn 2: ${after1} → ${after2}`);
    await applyDamageToCreature(SLUG, 'z1', 1, { sourceId: BEX, damageType: 'Fire', via: 'spell' } as never);
    await sleep(300);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), [], 'damage ends it');
    assert.ok(!getStateEngine(SLUG).hasHookFromSource('z1', 'Turn Undead'), 'the flee order is gone too');
    f.teardown();
  });

  check('Turn Undead: ends when the Cleric is Incapacitated', async () => {
    await asCleric(2);
    const f = fight({ z1: { gx: 4, gy: 5 } }, false, {}, { types: { z1: 'Undead' } }); onMyTurn(f);
    await withDice(0, async () => castFeature(await spark(await char(), 'Turn Undead'), ['z1']));
    assert.ok(conditionsOf(f, 'z1').includes('Frightened'));
    await applyCondition(SLUG, ARIA, 'Stunned', undefined);
    await sleep(300);
    assert.deepStrictEqual(conditionsOf(f, 'z1'), []);
    f.teardown();
  });

  check('AI: an AI-controlled Cleric casts Divine Spark from its tactics, and stops once Channel Divinity is spent', async () => {
    const tactics = [{ id: 'm', name: 'Spark', defaultTarget: { strategy: 'closestEnemy' }, root: { id: 'g', type: 'group', condition: { kind: 'always' }, children: [
      { id: 'c', type: 'directive', kind: 'castSpell', spellName: 'Divine Spark' },
    ] } }] as never;
    await asCleric(2, { tactics, resourceUses: { channelDivinityCleric: 1 } });
    const f = fight({ z1: { gx: 5, gy: 5 } }); onMyTurn(f);
    await withDice(0, async () => runManoeuvres(SLUG, f.aria, await char(), { cid: SLUG, actor: f.aria, positions: dungeon.positions!, allParticipants: f.enc.turnOrder, round: 1 }));
    await sleep(800);
    assert.strictEqual(hpOf(f, 'z1'), 100 - 4, 'Divine Spark landed');
    assert.strictEqual(await poolLeft(), 0);
    f.aria.refillResources();
    await withDice(0, async () => runManoeuvres(SLUG, f.aria, await char(), { cid: SLUG, actor: f.aria, positions: dungeon.positions!, allParticipants: f.enc.turnOrder, round: 2 }));
    await sleep(500);
    assert.strictEqual(hpOf(f, 'z1'), 96, 'no second spark with the pool empty');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'and no action wasted on a refused cast');
    f.teardown();
  });

  check('Chat: a Divine Spark read as aimed at an ally is refused (nothing spent); the healing half heals them', async () => {
    await asCleric(2);
    const f = fight({ z1: { gx: 8, gy: 5 } }, true); onMyTurn(f);
    f.bex!.currentHp = 10;
    const refusals: string[] = [];
    await runCombatCommands(SLUG, f.enc, ARIA, [{ cmd: 'cast', spell: 'Divine Spark', on: BEX }] as never, r => refusals.push(r), () => {});
    await sleep(800);
    assert.strictEqual(f.bex!.currentHp, 10, 'Bex unhurt');
    assert.match(refusals.at(-1) ?? '', /would hurt Bex/);
    assert.strictEqual(await poolLeft(), undefined, 'no use spent');
    await withDice(0, async () => runCombatCommands(SLUG, f.enc, ARIA, [{ cmd: 'cast', spell: 'Divine Spark: Heal', on: BEX }] as never, r => refusals.push(r), () => {}));
    await sleep(1200);
    assert.strictEqual(f.bex!.currentHp, 10 + 1 + 3, `healed: ${refusals.at(-1)}`);
    f.teardown();
  });
});
