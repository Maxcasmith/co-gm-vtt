// Barbarian level 2 — Danger Sense (combat + exploration saves) and Reckless Attack (combat), on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/classes/barbarian2.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, RollBreakdown } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { Round } from '@/domain/encounter.ts';
import { runManoeuvres } from '@/combat/tactics/executionLoop.ts';
import { SLUG, aria, bootFixture, bow, castAttack, check, creatureHit, dungeon, fight, idOf, shutdownFixture, sleep, startTurnOf, swings, sword, plainSwing, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const asBarbarian = (level: number, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Barbarian', level, classes: [{ class: 'Barbarian', level }], conditions: [], resourceUses: {}, tactics: [], ...extra,
}));
const labels = (b: RollBreakdown | undefined) => (b?.modeSources ?? []).map(s => s.label);
/** A fight on Aria's turn — what onOwnTurn reads (Encounter.currentTurn). */
function myTurnFight() {
  const f = fight({ z1: { gx: 3, gy: 5 } });
  const round = new Round(1);
  f.enc.rounds.push(round);
  round.addTurn(f.aria);
  f.aria.refillResources();
  return f;
}
const reckless = async () => { aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey: 'recklessAttack', targetId: ARIA }); await sleep(600); };
const blocked: string[] = [];

describe('Barbarian 2', () => {
  beforeAll(async () => {
    await bootFixture('barbarian2');
    aria.on('combat:attack:blocked', ({ reason }: { reason: string }) => blocked.push(reason));
  });
  afterAll(shutdownFixture);

  // ── Danger Sense ──
  check('Danger Sense: Advantage on a Dexterity save in a fight', async () => {
    await asBarbarian(2);
    const f = fight({ z1: { gx: 6, gy: 5 } });
    const r = await rollSavingThrow(SLUG, ARIA, 'dex', 10);
    assert.strictEqual(r.breakdown?.mode, 'advantage');
    assert.ok(labels(r.breakdown).includes('Danger Sense'));
    f.teardown();
  });

  check('Danger Sense: not on other saves, not at Barbarian 1', async () => {
    await asBarbarian(2);
    const f = fight({ z1: { gx: 6, gy: 5 } });
    assert.ok(!labels((await rollSavingThrow(SLUG, ARIA, 'str', 10)).breakdown).includes('Danger Sense'), 'Strength save');
    await asBarbarian(1);
    assert.ok(!labels((await rollSavingThrow(SLUG, ARIA, 'dex', 10)).breakdown).includes('Danger Sense'), 'Barbarian 1');
    f.teardown();
  });

  check('Danger Sense: lost while Incapacitated, Stunned or Paralyzed', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    for (const name of ['Incapacitated', 'Stunned', 'Paralyzed'] as const) {
      await asBarbarian(2, { conditions: [{ name }] });
      assert.ok(!labels((await rollSavingThrow(SLUG, ARIA, 'dex', 10)).breakdown).includes('Danger Sense'), name);
    }
    await asBarbarian(2, { conditions: [{ name: 'Poisoned' }] });
    assert.ok(labels((await rollSavingThrow(SLUG, ARIA, 'dex', 10)).breakdown).includes('Danger Sense'), 'Poisoned is not Incapacitated');
    f.teardown();
  });

  check('Danger Sense: a multiclass Fighter 5 / Barbarian 2 has it; Fighter 5 / Barbarian 1 does not', async () => {
    const f = fight({ z1: { gx: 6, gy: 5 } });
    await asBarbarian(7, { class: 'Fighter', classes: [{ class: 'Fighter', level: 5 }, { class: 'Barbarian', level: 2 }] });
    assert.ok(labels((await rollSavingThrow(SLUG, ARIA, 'dex', 10)).breakdown).includes('Danger Sense'));
    await asBarbarian(6, { class: 'Fighter', classes: [{ class: 'Fighter', level: 5 }, { class: 'Barbarian', level: 1 }] });
    assert.ok(!labels((await rollSavingThrow(SLUG, ARIA, 'dex', 10)).breakdown).includes('Danger Sense'));
    f.teardown();
  });

  check('Danger Sense: an exploration Dexterity save rolls with it too', async () => {
    await asBarbarian(2);
    const results: { breakdown: RollBreakdown }[] = [];
    const fn = (r: { breakdown: RollBreakdown }) => results.push(r);
    aria.on('roll:result', fn);
    aria.emit('roll:save', { campaignId: SLUG, characterId: ARIA, stat: 'dex' });
    await sleep(800);
    aria.off('roll:result', fn);
    assert.strictEqual(results.at(-1)?.breakdown.mode, 'advantage');
    assert.ok(labels(results.at(-1)?.breakdown).includes('Danger Sense'));
  });

  // ── Reckless Attack ──
  check('Reckless: Advantage on a Strength attack, attacks against her too, no action spent', async () => {
    await asBarbarian(2);
    const f = myTurnFight();
    await reckless();
    assert.ok(f.aria.activeEffects.includes('Reckless'), `badge on: ${blocked.at(-1)}`);
    assert.strictEqual(f.aria.actionsRemaining, 1, 'costs no action');
    const swing = await plainSwing('z1');
    assert.strictEqual(swing.breakdown.mode, 'advantage');
    assert.ok(labels(swing.breakdown).includes('Reckless Attack'));
    await creatureHit(f, 'z1', 'advantage');
    assert.ok(labels(swings.at(-1)!.breakdown).includes('Target attacking recklessly'));
    f.teardown();
  });

  check('Reckless: lasts until her next turn starts, through enemy turns', async () => {
    await asBarbarian(2);
    const f = myTurnFight();
    await reckless();
    await creatureHit(f, 'z1', 'advantage'); // the enemy's turn, still reckless
    await startTurnOf(f, ARIA);
    assert.ok(!f.aria.activeEffects.includes('Reckless'), 'gone at the start of her next turn');
    await creatureHit(f, 'z1', 'normal');
    f.teardown();
  });

  check('Reckless: a Dexterity attack (a bow) gets no Advantage from it', async () => {
    await asBarbarian(2, { inventory: [sword, bow, { id: 'arrows', name: 'Arrows', type: 'ammunition', quantity: 20, usableBySlug: 'arrow' }] as never });
    const f = fight({ z1: { gx: 6, gy: 5 } });
    const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
    await reckless();
    assert.ok(f.aria.activeEffects.includes('Reckless'));
    const swing = await plainSwing('z1', bow);
    assert.ok(!labels(swing.breakdown).includes('Reckless Attack'), JSON.stringify(swing.breakdown.modeSources));
    f.teardown();
  });

  check('Reckless: refused after the turn\'s first attack roll — a weapon swing or a spell attack', async () => {
    await asBarbarian(2, { spells: ['Fire Bolt'] });
    let f = myTurnFight();
    await plainSwing('z1');
    blocked.length = 0;
    await reckless();
    assert.ok(!f.aria.activeEffects.includes('Reckless'));
    assert.match(blocked.at(-1) ?? '', /first attack roll/);
    f.teardown();
    f = myTurnFight();
    await castAttack('Fire Bolt', ['z1']);
    blocked.length = 0;
    await reckless();
    assert.ok(!f.aria.activeEffects.includes('Reckless'), 'a spell attack roll is an attack roll');
    f.teardown();
  });

  check('Reckless: refused off her turn, twice in a turn, and at Barbarian 1', async () => {
    await asBarbarian(2);
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.z.z1!); f.aria.refillResources();
    blocked.length = 0;
    await reckless();
    assert.ok(!f.aria.activeEffects.includes('Reckless'));
    assert.match(blocked.at(-1) ?? '', /only on your turn/);
    round.addTurn(f.aria);
    await reckless();
    blocked.length = 0;
    await reckless();
    assert.strictEqual(f.aria.activeEffects.filter(e => e === 'Reckless').length, 1);
    assert.match(blocked.at(-1) ?? '', /already on/);
    f.aria.activeEffects = [];
    await asBarbarian(1);
    await reckless();
    assert.ok(!f.aria.activeEffects.includes('Reckless'), 'Barbarian 1 has no Reckless Attack');
    f.teardown();
  });

  check('Reckless: an AI-controlled Barbarian declares it before its swing', async () => {
    await asBarbarian(2, {
      tactics: [{ id: 'm', name: 'Strike', defaultTarget: { strategy: 'closestEnemy' }, root: { id: 'g', type: 'group', condition: { kind: 'always' }, children: [
        { id: 'a', type: 'directive', kind: 'attackWithWeapon' },
        { id: 'r', type: 'directive', kind: 'useFeature', featureKey: 'recklessAttack' },
      ] } }] as never,
    });
    const f = myTurnFight();
    const char = (await getCharacter(SLUG, ARIA))!;
    const before = swings.length;
    await withDice(0.5, () => runManoeuvres(SLUG, f.aria, char, { cid: SLUG, actor: f.aria, positions: dungeon.positions!, allParticipants: f.enc.turnOrder, round: 1 }));
    await sleep(500);
    const mine = swings.slice(before);
    assert.ok(f.aria.activeEffects.includes('Reckless'), 'declared');
    assert.ok(mine.length >= 1 && labels(mine[0]!.breakdown).includes('Reckless Attack'), JSON.stringify(mine.map(s => s.breakdown.modeSources)));
    f.teardown();
  });

});
