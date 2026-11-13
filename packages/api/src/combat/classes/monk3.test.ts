// Monk level 3 — Deflect Attacks (Reaction: cut an attack's B/P/S damage by 1d10 + Dex + Monk level; at 0, a Focus Point
// redirects it) and Warrior of the Open Hand's Open Hand Technique (a Flurry hit Addles, Pushes or Topples), on the fixture.
//   LLM_STUB=1 npx vitest run src/combat/classes/monk3.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, DamageContext } from 'shared';
import { unarmedStrikeFor } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { Round } from '@/domain/encounter.ts';
import { registerReactionOffers } from '@/combat/runtime/lifecycle.ts';
import { DeflectAttacksHook, monkDc } from '@/combat/stateEngine/monkTechniques.ts';
import { SLUG, aria, bootFixture, check, conditionsOf, creatureAttack, dungeon, fight, hasHookOf, hpOf, idOf, shutdownFixture, sleep, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const OPEN_HAND = 'Warrior of the Open Hand';
const asMonk = (level: number, subclass: string = OPEN_HAND, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Monk', level, classes: [{ class: 'Monk', level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: level >= 5 ? 3 : 2,
  stats: { str: 10, dex: 16, con: 12, int: 10, wis: 14, cha: 8 }, resourceUses: {}, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0,
  inventory: [] as never, equipment: {}, tactics: [], spells: [], ...extra,
} as Character));
const char = async () => (await getCharacter(SLUG, ARIA))!;
const focusLeft = async () => (await char()).resourceUses?.['focusPoints'] ?? 3;
/** Answers each reaction offer with the first of its options whose key is in `keys` (decline otherwise), recording them all. */
function answer(...keys: string[]) {
  const offers: { options: { key?: string; spellName: string; sourceName: string }[] }[] = [];
  const fn = (o: { requestId: string; options: { key?: string; spellName: string; sourceName: string }[] }) => {
    offers.push(o);
    const pick = o.options.find(x => keys.includes(x.key ?? x.spellName));
    aria.emit('combat:reaction:respond', { requestId: o.requestId, spellName: pick ? (pick.key ?? pick.spellName) : null });
  };
  aria.on('combat:reaction:offer', fn);
  return { offers, stop: () => aria.off('combat:reaction:offer', fn) };
}
/** z1 next to Aria; her reaction brokers registered the way a fight's start does. */
async function setup(z: { gx: number; gy: number } = { gx: 3, gy: 5 }) {
  const f = fight({ z1: z });
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  registerReactionOffers(SLUG, await char());
  return f;
}
const slam = (f: ReturnType<typeof fight>, damage: string, damageType = 'Bludgeoning', range = 5) =>
  withDice(0.5, async () => { await creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage, damageType, range }); await sleep(1200); });
const punch = async (flurry: boolean) => {
  const fist = unarmedStrikeFor(await char());
  aria.emit('combat:attack', { attackerId: ARIA, attackerName: 'Aria', targetId: 'z1', weapon: fist, actionType: 'bonusAction', ...(flurry ? { flurry: true } : {}) });
  await sleep(1500);
};

describe('Monk 3', () => {
  beforeAll(async () => { await bootFixture('monk3'); });
  afterAll(shutdownFixture);

  // ── Deflect Attacks ──
  check('Deflect Attacks: a 20 Bludgeoning hit is cut by 1d10 + Dex 3 + Monk 3 (6 + 6 = 12) to 8, spending the Reaction', async () => {
    await asMonk(3);
    const f = await setup();
    const ans = answer('Deflect Attacks');
    await slam(f, '20');
    ans.stop();
    assert.strictEqual(ans.offers.length, 1);
    assert.strictEqual(f.aria.currentHp, 40 - 8);
    assert.strictEqual(f.aria.reactionsRemaining, 0);
    f.teardown();
  });

  check('Deflect Attacks: cut to 0, a Focus Point redirects it — z1 fails Dex vs DC 12 and takes 2d6 + 3 (11)', async () => {
    await asMonk(3);
    const f = await setup();
    const ans = answer('Deflect Attacks', 'Deflect Attacks>redirect');
    await slam(f, '10');
    ans.stop();
    assert.strictEqual(f.aria.currentHp, 40, 'nothing gets through');
    assert.deepStrictEqual(ans.offers.map(o => o.options[0]!.key), ['Deflect Attacks', 'Deflect Attacks>redirect']);
    assert.strictEqual(await focusLeft(), 2, 'one Focus Point of three');
    assert.strictEqual(hpOf(f, 'z1'), 100 - 11);
    assert.strictEqual(monkDc(await char()), 8 + 2 + 2);
    f.teardown();
  });

  check('Deflect Attacks: declining the redirect keeps the Focus Point; no redirect offer when damage gets through or no Focus is left', async () => {
    await asMonk(3);
    let f = await setup();
    let ans = answer('Deflect Attacks');
    await slam(f, '10');
    ans.stop();
    assert.strictEqual(ans.offers.length, 2, 'redirect offered');
    assert.strictEqual(await focusLeft(), 3, 'declined: kept');
    assert.strictEqual(hpOf(f, 'z1'), 100);
    f.teardown();
    await asMonk(3, OPEN_HAND, { resourceUses: { focusPoints: 0 } });
    f = await setup();
    ans = answer('Deflect Attacks', 'Deflect Attacks>redirect');
    await slam(f, '10');
    ans.stop();
    assert.strictEqual(ans.offers.length, 1, 'no Focus left: no redirect offer');
    f.teardown();
  });

  check('Deflect Attacks: a ranged attack redirects within 60 ft; a melee one only within 5 ft', async () => {
    await asMonk(3);
    let f = await setup({ gx: 8, gy: 5 }); // 30 ft off
    let ans = answer('Deflect Attacks', 'Deflect Attacks>redirect');
    await slam(f, '10', 'Piercing', 80);
    ans.stop();
    assert.strictEqual(ans.offers.length, 2, 'a ranged attack from 30 ft can be redirected');
    f.teardown();
    await asMonk(3);
    f = await setup({ gx: 4, gy: 5 }); // 10 ft: a reach weapon
    ans = answer('Deflect Attacks', 'Deflect Attacks>redirect');
    await slam(f, '10', 'Slashing', 10);
    ans.stop();
    assert.strictEqual(ans.offers.length, 1, 'melee from 10 ft: out of the redirect\'s 5 ft');
    f.teardown();
  });

  check('Deflect Attacks: not for Fire, not at Monk 2, not with the Reaction spent, not on spell (save) damage', async () => {
    await asMonk(3);
    let f = await setup();
    let ans = answer('Deflect Attacks');
    await slam(f, '10', 'Fire');
    ans.stop();
    assert.strictEqual(ans.offers.length, 0, 'Fire');
    f.aria.reactionsRemaining = 0;
    ans = answer('Deflect Attacks');
    await slam(f, '10');
    ans.stop();
    assert.strictEqual(ans.offers.length, 0, 'no Reaction');
    f.teardown();
    await asMonk(2, '');
    f = await setup();
    assert.ok(!getStateEngine(SLUG).has(`reaction-broker:deflect:${ARIA}`), 'Monk 2: no broker');
    f.teardown();
    const hook = new DeflectAttacksHook({ id: 'x', ownerId: ARIA, source: 'x' });
    const ctx = { sourceId: 'z1', targetId: ARIA, targetName: 'Aria', amount: 10, sourceName: 'Fireball', damageType: 'Fire' } as DamageContext;
    assert.strictEqual(hook.matches(ctx), false, 'no isMelee: not an attack');
    assert.strictEqual(hook.matches({ ...ctx, isMelee: false }), true, 'a ranged attack');
  });

  // ── Open Hand Technique ──
  check('Open Hand Technique: a Flurry hit offers Addle / Push / Topple; Topple — z1 fails Dex and is Prone', async () => {
    await asMonk(3);
    const f = await setup();
    aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey: 'flurryOfBlows', targetId: ARIA }); await sleep(700);
    const ans = answer('Topple');
    await withDice(0.5, () => punch(true));
    ans.stop();
    assert.deepStrictEqual(ans.offers[0]?.options.map(o => o.key), ['Addle', 'Push', 'Topple']);
    assert.ok(conditionsOf(f, 'z1').includes('Prone'));
    f.teardown();
  });

  check('Open Hand Technique: Push shoves z1 15 ft; Addle locks its Opportunity Attacks', async () => {
    await asMonk(3);
    let f = await setup();
    aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey: 'flurryOfBlows', targetId: ARIA }); await sleep(700);
    let ans = answer('Push');
    await withDice(0.5, () => punch(true));
    ans.stop();
    assert.strictEqual(dungeon.positions!['z1']!.gx, 6, 'from 3 to 6: 15 ft away');
    f.teardown();
    await asMonk(3);
    f = await setup();
    aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey: 'flurryOfBlows', targetId: ARIA }); await sleep(700);
    ans = answer('Addle');
    await withDice(0.5, () => punch(true));
    ans.stop();
    assert.ok(hasHookOf('z1', 'opportunityAttackLock'), 'Addled');
    f.teardown();
  });

  check('Open Hand Technique: not on an ordinary Unarmed Strike, not for a Monk 3 of no tradition', async () => {
    await asMonk(3);
    let f = await setup();
    f.aria.attackActionTaken = true;
    let ans = answer('Topple');
    await withDice(0.5, () => punch(false));
    ans.stop();
    assert.strictEqual(ans.offers.length, 0, 'not a Flurry strike');
    f.teardown();
    await asMonk(3, '');
    f = await setup();
    aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey: 'flurryOfBlows', targetId: ARIA }); await sleep(700);
    ans = answer('Topple');
    await withDice(0.5, () => punch(true));
    ans.stop();
    assert.strictEqual(ans.offers.length, 0);
    assert.ok(!conditionsOf(f, 'z1').includes('Prone'));
    f.teardown();
  });
});
