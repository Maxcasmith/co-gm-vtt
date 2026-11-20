// Homebrew Hunter Hunter's Echo (shared rules/enemySkill.ts, socketHandlers/enemySkill.ts): Study lists the moves a creature
// has used this fight with their chance, spends the Action and rolls; a success learns the move, full slots ask which gives way.
//   LLM_STUB=1 npx vitest run src/combat/classes/enemySkill.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, EnemySkill, StudyOption } from 'shared';
import { enemySkillSpell, resourceCurrent } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { SLUG, aria, bootFixture, cast, check, fight, hpOf, idOf, shutdownFixture, sleep, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const asHunter = (choice: string | undefined, enemySkills: EnemySkill[] = []) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Ranger', level: 3, classes: [{ class: 'Ranger', level: 3, subclass: 'Hunter' }], proficiencyBonus: 2,
  stats: { ...c.stats, int: 10, wis: 14 }, resourceUses: {}, conditions: [], spells: ["Hunter's Mark"], spellSources: { "Hunter's Mark": 'Ranger' }, spellSlotsUsed: [],
  featureChoices: { "Hunter's Prey": ['Colossus Slayer'], ...(choice ? { "Hunter's Echo": [choice] } : {}) }, enemySkills,
} as Character));
const char = async () => (await getCharacter(SLUG, ARIA))!;
/** Aria's turn against z1, which has bitten once while under her Hunter's Mark (`marked`) but never used its Claw. */
async function onMyTurn(marked = true) {
  const f = fight({ z1: { gx: 3, gy: 5 } });
  const z = f.z['z1']!.creature!;
  z.attacks = [{ name: 'Bite', bonus: 4, damage: '1d6' }, { name: 'Claw', bonus: 4, damage: '1d4' }];
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  if (marked) {
    await cast("Hunter's Mark", ['z1']);
    z.usedMoves.add(`${ARIA}:attack:Bite`);
    f.aria.refillResources();
    await updateCharacter(SLUG, ARIA, c => ({ ...c, resourceUses: {}, spellSlotsUsed: [] }));
  } else z.usedMoves.add(`${ARIA}:attack:Bite`);
  return f;
}
/** The next payload the server sends on `event` (or undefined after a wait). */
function next<T>(event: string): Promise<T | undefined> {
  return new Promise(resolve => {
    const fn = (p: T) => { aria.off(event, fn); resolve(p); };
    aria.on(event, fn);
    setTimeout(() => { aria.off(event, fn); resolve(undefined); }, 1500);
  });
}
const skill = (name: string): EnemySkill => ({ id: `attack:${name}`, name, from: 'Wolf', cr: 0.25, move: { kind: 'attack', name, bonus: 4, damage: '1d6' } });

describe("Hunter's Echo (homebrew Hunter)", () => {
  beforeAll(async () => { await bootFixture('enemySkill'); });
  afterAll(shutdownFixture);

  check('Study lists only the moves the creature has used, with DC and chance; without the feature nothing comes back', async () => {
    await asHunter('Enable');
    let f = await onMyTurn();
    let moves = next<{ moves: StudyOption[]; slots: number }>('combat:study:moves');
    aria.emit('combat:study:open', { targetId: 'z1' });
    const got = await moves;
    assert.deepStrictEqual(got?.moves.map(m => m.name), ['Bite'], 'the unused Claw is not listed');
    assert.strictEqual(got?.moves[0]?.dc, 11, 'CR 1 attack: DC 11');
    assert.strictEqual(got?.moves[0]?.chance, 0.55, 'Int 10, Ranger 3: +1, 55%');
    assert.strictEqual(got?.slots, 2);
    f.teardown();

    await asHunter('Decline');
    f = await onMyTurn();
    moves = next('combat:study:moves');
    aria.emit('combat:study:open', { targetId: 'z1' });
    assert.strictEqual(await moves, undefined, 'declined: no Study list');
    f.teardown();
  });

  check("Study needs Hunter's Mark on the creature: unmarked, nothing is listed or learnable", async () => {
    await asHunter('Enable');
    const f = await onMyTurn(false);
    const blocked = next<{ reason: string }>('combat:attack:blocked');
    aria.emit('combat:study:open', { targetId: 'z1' });
    assert.ok((await blocked)?.reason.includes("Hunter's Mark"), 'told why');
    await withDice(0.999, async () => { aria.emit('combat:study:learn', { targetId: 'z1', moveId: 'attack:Bite' }); await sleep(800); });
    assert.deepStrictEqual((await char()).enemySkills ?? [], [], 'no learning without the mark');
    assert.ok(f.aria.hasResource('action'), 'and no Action spent');
    f.teardown();
  });

  check('A success learns the move and spends the Action; a failure spends it and learns nothing', async () => {
    await asHunter('Enable');
    let f = await onMyTurn();
    await withDice(0, async () => { aria.emit('combat:study:learn', { targetId: 'z1', moveId: 'attack:Bite' }); await sleep(1000); });
    assert.deepStrictEqual((await char()).enemySkills ?? [], [], 'a 1 fails');
    assert.ok(!f.aria.hasResource('action'), 'the Action is spent on a failure');
    f.teardown();

    f = await onMyTurn();
    await withDice(0.999, async () => { aria.emit('combat:study:learn', { targetId: 'z1', moveId: 'attack:Bite' }); await sleep(1000); });
    const learned = (await char()).enemySkills ?? [];
    assert.deepStrictEqual(learned.map(s => `${s.from}:${s.name}`), ['z1:Bite']);
    assert.ok(!f.aria.hasResource('action'), 'the Action is spent');
    f.teardown();

    f = await onMyTurn();
    await withDice(0.999, async () => { aria.emit('combat:study:learn', { targetId: 'z1', moveId: 'attack:Claw' }); await sleep(800); });
    assert.strictEqual((await char()).enemySkills?.length, 1, 'a move it never used can\'t be learned');
    assert.ok(f.aria.hasResource('action'), 'and the Action isn\'t spent on it');
    f.teardown();
  });

  check('Full slots: the server asks; replacing swaps the move in, cancelling keeps the old ones', async () => {
    await asHunter('Enable', [skill('Gore'), skill('Rend')]);
    let f = await onMyTurn();
    let full = next<{ skill: EnemySkill }>('combat:study:full');
    await withDice(0.999, async () => { aria.emit('combat:study:learn', { targetId: 'z1', moveId: 'attack:Bite' }); await sleep(800); });
    assert.strictEqual((await full)?.skill.name, 'Bite');
    aria.emit('combat:study:keep', { replaceId: null });
    await sleep(500);
    assert.deepStrictEqual((await char()).enemySkills?.map(s => s.name), ['Gore', 'Rend'], 'cancelled: unchanged');
    f.teardown();

    f = await onMyTurn();
    full = next('combat:study:full');
    await withDice(0.999, async () => { aria.emit('combat:study:learn', { targetId: 'z1', moveId: 'attack:Bite' }); await sleep(800); });
    assert.ok(await full);
    aria.emit('combat:study:keep', { replaceId: 'attack:Gore' });
    await sleep(500);
    assert.deepStrictEqual((await char()).enemySkills?.map(s => s.name), ['Bite', 'Rend'], 'Bite replaced Gore');
    f.teardown();
  });

  check("Favored Enemy casts a learned attack: the Ranger's own to-hit, the creature's damage, one Favored Enemy use, no slot", async () => {
    const bite: EnemySkill = { id: 'attack:Bite', name: 'Bite', from: 'Wolf', cr: 0.25, move: { kind: 'attack', name: 'Bite', bonus: 4, damage: '2d4+2', damageType: 'Piercing' } };
    await asHunter('Enable', [bite]);
    const f = await onMyTurn();
    const before = hpOf(f, 'z1');
    await withDice(0.999, async () => {
      aria.emit('combat:spell:attack', { casterId: ARIA, casterName: 'Aria', spell: enemySkillSpell(bite), slotLevel: 0, targetIds: ['z1'] });
      await sleep(1500);
    });
    assert.ok(before - hpOf(f, 'z1') >= 10, `a max roll of 2d4+2 lands: ${before - hpOf(f, 'z1')}`);
    assert.strictEqual(resourceCurrent(await char(), 'favoredEnemy'), 1, 'one Favored Enemy use spent (2 at Ranger 3)');
    assert.deepStrictEqual((await char()).spellSlotsUsed ?? [], [], 'no spell slot spent');
    f.teardown();
  });

  check("A learned area move: the Ranger's save DC, everything in the area; without the move it's refused", async () => {
    const blast: EnemySkill = { id: 'action:blast', name: 'Frost Blast', from: 'Wight', cr: 3, move: { id: 'blast', kind: 'aoe', name: 'Frost Blast', range: 60, radius: 10, damage: '2d6', damageType: 'Cold', saveAbility: 'con', saveDC: 13 } };
    await asHunter('Enable', [blast]);
    let f = await onMyTurn();
    let before = hpOf(f, 'z1');
    await withDice(0, async () => {
      aria.emit('combat:spell:cast', { casterId: ARIA, casterName: 'Aria', spell: enemySkillSpell(blast), slotLevel: 0, targetIds: ['z1'], aimGx: 3, aimGy: 5 });
      await sleep(1500);
    });
    assert.ok(hpOf(f, 'z1') < before, 'z1 in the area takes the cold damage on a failed save');
    assert.strictEqual(resourceCurrent(await char(), 'favoredEnemy'), 1);
    f.teardown();

    await asHunter('Enable', []);
    f = await onMyTurn();
    before = hpOf(f, 'z1');
    aria.emit('combat:spell:cast', { casterId: ARIA, casterName: 'Aria', spell: enemySkillSpell(blast), slotLevel: 0, targetIds: ['z1'], aimGx: 3, aimGy: 5 });
    await sleep(1000);
    assert.strictEqual(hpOf(f, 'z1'), before, 'a move she never learned is refused');
    f.teardown();
  });
});
