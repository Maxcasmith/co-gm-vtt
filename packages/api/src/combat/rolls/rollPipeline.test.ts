// The generic roll stages (beforeRoll → afterRoll → onRollResolved, combat/runtime/rollPipeline.ts), roll DCs
// (rollDcs.ts) and Tactical Mind on them (TacticalMindHook), on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/rolls/rollPipeline.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, ReactionOfferOption, RollContext } from 'shared';
import { RESOLVE_MAX } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { Hook } from '@/combat/stateEngine/Hook.ts';
import { rollSkillCheck } from '@/combat/runtime/rolls.ts';
import { attackRollStages } from '@/combat/runtime/rollPipeline.ts';
import { checkDcs, dcOutcome, rememberCheckRequests, saveDcs } from '@/rollDcs.ts';
import { skillAndDcs } from '@/tag-processor.ts';
import { DC_TIERS } from '@/inferDifficulty.ts';
import { OBSTACLE_VALUES } from '@/dungeon/obstacle.ts';
import { SLUG, aria, bootFixture, check, dungeon, fight, idOf, plainSwing, shutdownFixture, sleep } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const asFighter = (level: number, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Fighter', level, classes: [{ class: 'Fighter', level }], proficiencyBonus: 2, exhaustion: 0, currentHp: 40,
  stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, skillProficiencies: [], resourceUses: {}, conditions: [], ...extra,
} as Character));
const swLeft = async () => (await getCharacter(SLUG, ARIA))!.resourceUses?.['secondWind'] ?? 2;
/** Math.random answers `values` in turn, then 0.5. */
const seq = async <T>(values: number[], fn: () => Promise<T>) => { let i = 0; const real = Math.random; Math.random = () => values[i++] ?? 0.5; try { return await fn(); } finally { Math.random = real; } };
/** Answers each reaction offer with `answer` (null declines), keeping what was offered. */
function answering(answer: string | null) {
  const offers: ReactionOfferOption[][] = [];
  const fn = (o: { requestId: string; options: ReactionOfferOption[] }) => { offers.push(o.options); aria.emit('combat:reaction:respond', { requestId: o.requestId, spellName: answer }); };
  aria.on('combat:reaction:offer', fn);
  return { offers, stop: () => aria.off('combat:reaction:offer', fn) };
}
const explorationCheck = async (skill: string, stat = 'str') => {
  const results: { total: number; description: string }[] = [];
  const fn = (r: { total: number; description: string }) => results.push(r);
  aria.on('roll:result', fn);
  aria.emit('roll:check', { campaignId: SLUG, characterId: ARIA, stat, skill });
  await sleep(1200);
  aria.off('roll:result', fn);
  return results;
};
/** A spy on one roll stage: every context it saw, in order. */
class Spy extends Hook<'beforeRoll' | 'afterRoll' | 'onRollResolved'> {
  constructor(readonly stage: 'beforeRoll' | 'afterRoll' | 'onRollResolved', private readonly seen: string[]) { super({ ownerId: 'spy', source: 'spy' }); }
  matches(): boolean { return true; }
  apply(ctx: RollContext): void { this.seen.push(`${this.stage}:${ctx.kind}:${ctx.label}`); }
}

describe('Roll pipeline', () => {
  beforeAll(async () => { await bootFixture('rolls'); });
  afterAll(shutdownFixture);

  check('stages fire in order for an exploration check, and its log line is posted once', async () => {
    await asFighter(1);
    const seen: string[] = [];
    const spies = (['beforeRoll', 'afterRoll', 'onRollResolved'] as const).map(st => new Spy(st, seen));
    for (const s of spies) getStateEngine(SLUG).register(s);
    const results = await explorationCheck('Athletics');
    for (const s of spies) getStateEngine(SLUG).unregister(s.id);
    assert.deepStrictEqual(seen, ['beforeRoll:check:Athletics', 'afterRoll:check:Athletics', 'onRollResolved:check:Athletics']);
    assert.strictEqual(results.filter(r => /rolls Athletics/.test(r.description)).length, 1, 'one log line');
  });

  check('a weapon attack passes the generic stages too, after its own', async () => {
    await asFighter(1);
    const f = fight({ z1: { gx: 3, gy: 5 } });
    f.enc.rounds.push(new (await import('@/domain/encounter.ts')).Round(1)); f.aria.refillResources();
    const seen: string[] = [];
    const spy = new Spy('afterRoll', seen); getStateEngine(SLUG).register(spy);
    await plainSwing('z1');
    getStateEngine(SLUG).unregister(spy.id);
    assert.ok(seen.some(s => s.startsWith('afterRoll:attack:')), seen.join());
    f.teardown();
  });

  check('DCs: the DM tag\'s difficulties as DC_TIERS, ascending; a requested DC waits for that player\'s roll and is used once; saves by stat name; nothing set → inferred', async () => {
    assert.deepStrictEqual(skillAndDcs('Investigation|hard, medium,easy'), { skill: 'Investigation', dcs: [8, 13, 18] });
    assert.deepStrictEqual(skillAndDcs('Athletics|Extreme'), { skill: 'Athletics', dcs: [23] });
    assert.deepStrictEqual(skillAndDcs('Athletics'), { skill: 'Athletics' }, 'no difficulty: the roll infers one');
    assert.deepStrictEqual([skillAndDcs('Athletics|16').dcs, skillAndDcs('Athletics|15').dcs], [[18], [13]], 'a number reads as its nearest tier');
    const c = (await getCharacter(SLUG, ARIA))!;
    rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Athletics', type: 'check', dcs: [15] }, { player: 'Aria', skill: 'Dexterity', type: 'save', dcs: [13] }]);
    assert.deepStrictEqual((await checkDcs(SLUG, c, 'athletics')).requested, [15]);
    const again = await checkDcs(SLUG, c, 'Athletics');
    assert.ok(again.all.length === 1 && again.all[0]! >= DC_TIERS.medium && !again.all.includes(15), 'used once: the next roll infers its own (medium under the stub, plus any light)');
    assert.deepStrictEqual(await saveDcs(SLUG, c, 'dex'), [13], 'Dexterity in the tag, dex from the sheet');
    assert.deepStrictEqual(await saveDcs(SLUG, c, 'dex'), [DC_TIERS.medium], 'a save nothing set a DC for infers one');
    assert.deepStrictEqual([dcOutcome(15, [15]), dcOutcome(14, [15]), dcOutcome(14, [8, 13, 16, 21]), dcOutcome(14, [])], ['success', 'failure', 'reaches 2 of 4', undefined]);
  });

  check('DCs: a search counts every hidden thing it could turn up', async () => {
    const c = (await getCharacter(SLUG, ARIA))!;
    const saved = dungeon.entities;
    dungeon.entities = [
      { id: 'h1', type: 'object', name: 'Loose stone', x: 3, y: 5, discovered: false, hideDC: 13, width: 1, height: 1 },
      { id: 'h2', type: 'object', name: 'Scratch marks', x: 4, y: 5, discovered: false, hideDC: 8, width: 1, height: 1 },
      { id: 'h3', type: 'object', name: 'Far niche', x: 12, y: 9, discovered: false, hideDC: 21, width: 1, height: 1 },
    ] as never;
    dungeon.positions = { ...dungeon.positions, Aria: { gx: 2, gy: 5 } };
    try { assert.deepStrictEqual((await checkDcs(SLUG, c, 'Investigation')).all, [8, 13], 'not the one out of reach'); }
    finally { dungeon.entities = saved; }
  });

  check('DCs: darkness where the roller stands raises a requested DC (the obstacle value); a look or a search is left to its own penalty', async () => {
    const c = { ...(await getCharacter(SLUG, ARIA))!, species: 'Human' };
    const saved = { illumination: dungeon.illumination, lightSources: dungeon.lightSources, entities: dungeon.entities };
    Object.assign(dungeon, { illumination: 0.05, lightSources: {}, entities: [] });
    try {
      rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Athletics', type: 'check', dcs: [13] }, { player: 'Aria', skill: 'Perception', type: 'check', dcs: [13] }]);
      assert.deepStrictEqual((await checkDcs(SLUG, c, 'Athletics')).requested, [13 + OBSTACLE_VALUES.dark]);
      assert.deepStrictEqual((await checkDcs(SLUG, c, 'Perception')).requested, [13]);
    } finally { Object.assign(dungeon, saved); }
  });

  // ── Tactical Mind ──
  check('Tactical Mind: a failed check below its DC is offered +1d10, the sidebar shows the roll; a d10 that clears it spends Second Wind', async () => {
    await asFighter(2);
    rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Athletics', type: 'check', dcs: [15] }]);
    const ans = answering('Tactical Mind');
    const results = await seq([0.45, 0.95], () => explorationCheck('Athletics')); // d20 10, then a d10 of 10
    ans.stop();
    const offer = ans.offers.flat().find(o => o.kind === 'boost');
    assert.ok(offer, 'offered');
    assert.deepStrictEqual(offer.roll, { d20: 10, total: 10 });
    assert.strictEqual(results.at(-1)?.total, 20);
    assert.match(results.at(-1)?.description ?? '', /success/);
    assert.strictEqual(await swLeft(), 1);
  });

  check('Tactical Mind: still short — the d10 is added but Second Wind is kept; declined — nothing changes', async () => {
    await asFighter(2);
    rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Athletics', type: 'check', dcs: [15] }]);
    let ans = answering('Tactical Mind');
    let results = await seq([0.45, 0], () => explorationCheck('Athletics')); // 10, then a d10 of 1
    ans.stop();
    assert.strictEqual(results.at(-1)?.total, 11);
    assert.match(results.at(-1)?.description ?? '', /failure/);
    assert.strictEqual(await swLeft(), 2, 'kept');
    rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Athletics', type: 'check', dcs: [15] }]);
    ans = answering(null);
    results = await seq([0.45, 0.95], () => explorationCheck('Athletics'));
    ans.stop();
    assert.strictEqual(results.at(-1)?.total, 10);
    assert.strictEqual(await swLeft(), 2);
  });

  check('Tactical Mind: several DCs [8,13,16,21] at 14 — offered; reaching 16 spends it, reaching only 15 keeps it', async () => {
    await asFighter(2);
    rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Investigation', type: 'check', dcs: [16, 13, 8, 21] }]);
    let ans = answering('Tactical Mind');
    await seq([0.65, 0.25], () => explorationCheck('Investigation', 'int')); // 14, then a d10 of 3 → 17
    ans.stop();
    assert.strictEqual(await swLeft(), 1, '16 cleared');
    rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Investigation', type: 'check', dcs: [16, 13, 8, 21] }]);
    ans = answering('Tactical Mind');
    await seq([0.65, 0], () => explorationCheck('Investigation', 'int')); // 14, then a 1 → 15
    ans.stop();
    assert.strictEqual(await swLeft(), 1, 'no new DC cleared: kept');
  });

  check('Tactical Mind: no offer on a pass, at Fighter 1, or with no Second Wind', async () => {
    const ans = answering('Tactical Mind');
    await asFighter(2);
    rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Athletics', type: 'check', dcs: [5] }]);
    await seq([0.45], () => explorationCheck('Athletics')); // 10 vs 5: a pass
    await asFighter(1);
    rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Athletics', type: 'check', dcs: [15] }]);
    await seq([0.45], () => explorationCheck('Athletics'));
    await asFighter(2, { resourceUses: { secondWind: 0 } });
    rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Athletics', type: 'check', dcs: [15] }]);
    await seq([0.45], () => explorationCheck('Athletics'));
    ans.stop();
    assert.strictEqual(ans.offers.flat().filter(o => o.kind === 'boost').length, 0);
  });

  check('Tactical Mind: a combat check with its DC (rollSkillCheck) offers it too; an offline hero (no socket) just keeps the roll', async () => {
    await asFighter(2);
    const f = fight({ z1: { gx: 6, gy: 5 } });
    const ans = answering('Tactical Mind');
    const r = await seq([0.45, 0.95], () => rollSkillCheck(SLUG, ARIA, 'Athletics', 15));
    ans.stop();
    assert.ok(r.succeeded && r.total === 20);
    await updateCharacter(SLUG, idOf('Bex'), c => ({ ...c, class: 'Fighter', level: 2, classes: [{ class: 'Fighter', level: 2 }], stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, resourceUses: {} } as Character));
    const offline = await seq([0.45, 0.95], () => rollSkillCheck(SLUG, idOf('Bex'), 'Athletics', 15));
    assert.ok(!offline.succeeded, 'no one there to take it');
    f.teardown();
  });

  // ── Heroic Inspiration (2024): a failed d20 test with a full Resolve meter is offered a reroll; the new roll stands ──
  const resolveOf = async () => (await getCharacter(SLUG, ARIA))!.resolve ?? 0;
  check('Heroic Inspiration: a failed check is offered a reroll; taken, the new d20 stands and the meter empties', async () => {
    await asFighter(1, { resolve: RESOLVE_MAX });
    rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Athletics', type: 'check', dcs: [15] }]);
    const ans = answering('Heroic Inspiration');
    const results = await seq([0.45, 0.95], () => explorationCheck('Athletics')); // 10, rerolled to 20
    ans.stop();
    const offer = ans.offers.flat().find(o => o.kind === 'heroicReroll');
    assert.ok(offer, 'offered');
    assert.deepStrictEqual(offer.roll, { d20: 10, total: 10 });
    assert.strictEqual(results.at(-1)?.total, 20);
    assert.match(results.at(-1)?.description ?? '', /success/);
    assert.strictEqual(await resolveOf(), 0, 'spent');
  });

  check('Heroic Inspiration: the new roll stands even when it is worse; declined, the meter stays full', async () => {
    await asFighter(1, { resolve: RESOLVE_MAX });
    rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Athletics', type: 'check', dcs: [15] }]);
    let ans = answering('Heroic Inspiration');
    let results = await seq([0.45, 0], () => explorationCheck('Athletics')); // 10, rerolled to 1
    ans.stop();
    assert.strictEqual(results.at(-1)?.total, 1);
    assert.strictEqual(await resolveOf(), 0);
    await asFighter(1, { resolve: RESOLVE_MAX });
    rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Athletics', type: 'check', dcs: [15] }]);
    ans = answering(null);
    results = await seq([0.45, 0.95], () => explorationCheck('Athletics'));
    ans.stop();
    assert.strictEqual(results.at(-1)?.total, 10);
    assert.strictEqual(await resolveOf(), RESOLVE_MAX, 'kept');
  });

  check('Heroic Inspiration: no offer on a pass or with a part-full meter', async () => {
    const ans = answering('Heroic Inspiration');
    await asFighter(1, { resolve: RESOLVE_MAX });
    rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Athletics', type: 'check', dcs: [5] }]);
    await seq([0.45], () => explorationCheck('Athletics')); // 10 vs 5
    await asFighter(1, { resolve: RESOLVE_MAX - 1 });
    rememberCheckRequests(SLUG, [{ player: 'Aria', skill: 'Athletics', type: 'check', dcs: [15] }]);
    await seq([0.45], () => explorationCheck('Athletics'));
    ans.stop();
    assert.strictEqual(ans.offers.flat().filter(o => o.kind === 'heroicReroll').length, 0);
  });

  check('Heroic Inspiration: a combat check against its DC (rollSkillCheck) is offered too', async () => {
    await asFighter(1, { resolve: RESOLVE_MAX });
    const f = fight({ z1: { gx: 6, gy: 5 } });
    const ans = answering('Heroic Inspiration');
    const r = await seq([0.45, 0.95], () => rollSkillCheck(SLUG, ARIA, 'Athletics', 15));
    ans.stop();
    assert.ok(r.succeeded && r.total === 20);
    assert.strictEqual(await resolveOf(), 0);
    f.teardown();
  });

  check('Heroic Inspiration: a missed attack (attackRollStages, every attack path) is offered; a natural 1 misses whatever the bonus', async () => {
    await asFighter(1, { resolve: RESOLVE_MAX });
    const atk = { attackerId: ARIA, attackerName: 'Aria', targetId: 'z1', targetName: 'z1', targetIsPlayer: false, sourceName: 'Longsword', d20: 1, attackBonus: 30, ac: 12, total: 31, hit: false };
    const ans = answering('Heroic Inspiration');
    await seq([0.95], () => attackRollStages(SLUG, atk));
    ans.stop();
    assert.ok(ans.offers.flat().some(o => o.kind === 'heroicReroll'), 'a natural 1 is a miss');
    assert.strictEqual(atk.d20, 20, 'rerolled');
    assert.strictEqual(await resolveOf(), 0);
  });
});
