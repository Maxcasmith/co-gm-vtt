// Level 11, every class (2024 PHB / SRD 5.2.1): Relentless Rage, Two Extra Attacks, Fleet Step, Radiant Strikes, Superior
// Hunter's Prey, Improved Cunning Strike, Mystic Arcanum (6th), and 6th-level spellcasting.
//   LLM_STUB=1 npx vitest run src/combat/classes/level11.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { RELENTLESS_RAGE_USES, applyResourceRestRegain, attacksPerAction, levelGains, martialArtsDie, spellSlotTable } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { getStateEngine } from '@/state.ts';
import { measureHero } from '@/dungeon/bossBudget.ts';
import { buildPlayerParticipant } from '@/combat/runtime/lifecycle.ts';
import { registerPassiveClassHooks } from '@/combat/stateEngine/passiveClassHooks.ts';
import { SLUG, aria, bootFixture, bow, castAt, character, check, conditionsOf, creatureAttack, dungeon, fight, granted, hpOf, idOf, plainSwing, replyToOffers, shutdownFixture, sleep, sword, swingAt, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
type Sub = { subclass?: string };
const as = (cls: string, level: number, extra: Partial<Character> & Sub = {}) => updateCharacter(SLUG, ARIA, c => {
  const { subclass, ...rest } = extra;
  return {
    ...c, class: cls, level, classes: [{ class: cls, level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: 4,
    stats: { str: 16, dex: 16, con: 10, int: 10, wis: 16, cha: 16 }, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0, death: undefined, deathState: undefined, // Relentless Rage drops her: a death record would mark her dead for every later test
    resourceUses: {}, spellSlotsUsed: [], spells: character('Aria').spells, invocations: [], feats: [], featureChoices: {}, spellSources: {},
    inventory: [sword, bow] as never, equipment: { mainHand: 'longsword' },
    ...rest,
  } as Character;
});
const sheet = async () => (await getCharacter(SLUG, ARIA))!;
function myTurn(zombies: Record<string, { gx: number; gy: number }> = { z1: { gx: 3, gy: 5 } }, withAlly = false) {
  const f = fight(zombies, withAlly);
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const use = async (abilityKey: string) => {
  aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA });
  await sleep(700);
};
/** Answers each reaction offer in turn with the next of `picks` (then declines). */
const answerInOrder = (picks: string[]) => {
  const offers: { options: { spellName: string }[] }[] = [];
  const fn = (o: { requestId: string; options: { spellName: string }[] }) => { offers.push(o); aria.emit('combat:reaction:respond', { requestId: o.requestId, spellName: picks.shift() ?? null }); };
  aria.on('combat:reaction:offer', fn);
  return { offers, stop: () => aria.off('combat:reaction:offer', fn) };
};
const rapier = { ...sword, id: 'rapier', name: 'Rapier', isFinesse: true };

describe('Level 11', () => {
  beforeAll(async () => { await bootFixture('level11'); });
  afterAll(shutdownFixture);

  // ── Barbarian: Relentless Rage ──
  check('Relentless Rage: a raging Barbarian 11 dropped to 0 saves Con (DC 10, then 15, 20) to stand at 22 HP; a rest resets the DC; not raging or Barbarian 10, down', async () => {
    const drop = async (f: ReturnType<typeof myTurn>) => {
      f.aria.currentHp = 5;
      await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4+40' }));
      return f.aria.currentHp;
    };
    // Bex stands in each fight: Aria alone at 0 would be a wipe, and a wipe ends the session for every later test.
    await as('Barbarian', 11);
    let f = myTurn(undefined, true);
    await use('rage');
    assert.strictEqual(await drop(f), 22, 'DC 10: d20 11 + Con prof 4');
    assert.strictEqual(await drop(f), 22, 'DC 15: 15 makes it');
    assert.strictEqual(await drop(f), 0, 'DC 20: down');
    assert.strictEqual((await sheet()).resourceUses?.[RELENTLESS_RAGE_USES], 3);
    assert.strictEqual(applyResourceRestRegain(await sheet(), 'short')[RELENTLESS_RAGE_USES], undefined, 'a Short Rest resets it');
    f.teardown();
    await as('Barbarian', 11);
    f = myTurn(undefined, true);
    assert.strictEqual(await drop(f), 0, 'not raging');
    f.teardown();
    await as('Barbarian', 10);
    f = myTurn(undefined, true);
    await use('rage');
    assert.strictEqual(await drop(f), 0, 'Barbarian 10');
    f.teardown();
  });

  // ── Fighter: Two Extra Attacks ──
  check('Two Extra Attacks: three attacks at Fighter 11, two at 10', async () => {
    assert.strictEqual(attacksPerAction({ class: 'Fighter', level: 11, classes: [{ class: 'Fighter', level: 11 }] }), 3);
    assert.strictEqual(attacksPerAction({ class: 'Fighter', level: 10, classes: [{ class: 'Fighter', level: 10 }] }), 2);
  });

  // ── Monk (Open Hand): Fleet Step ──
  check('Fleet Step: after Patient Defense (a Bonus Action), an Open Hand 11 takes Step of the Wind free — once; Open Hand 10 can\'t', async () => {
    for (const [level, free] of [[11, true], [10, false]] as const) {
      await as('Monk', level, { subclass: 'Warrior of the Open Hand', inventory: [] as never, equipment: {} });
      const f = myTurn();
      buildPlayerParticipant(SLUG, 'Aria', await sheet(), false); // sets fleetStep, as joining does
      f.aria.fleetStep = level >= 11; // the fight's own participant (the fixture builds its own)
      await use('patientDefense');
      assert.strictEqual(f.aria.bonusActionsRemaining, 0);
      granted.length = 0;
      await use('stepOfTheWind');
      assert.strictEqual(granted.length, free ? 1 : 0, `Open Hand ${level}: a free Step of the Wind`);
      granted.length = 0;
      await use('stepOfTheWind');
      assert.strictEqual(granted.length, 0, 'not twice');
      f.teardown();
    }
  });

  // ── Paladin: Radiant Strikes ──
  check('Radiant Strikes: a Paladin 11 melee hit adds 1d8 Radiant every time; a bow shot doesn\'t; Paladin 10 none; measureHero counts it', async () => {
    const hit = async (level: number, weapon: typeof sword) => {
      await as('Paladin', level);
      const f = myTurn({ z1: { gx: weapon === sword ? 3 : 6, gy: 5 } });
      registerPassiveClassHooks(getStateEngine(SLUG), ARIA, await sheet());
      await withDice(0.5, async () => { await (weapon === sword ? plainSwing('z1') : swingAt('z1', bow)); });
      const first = 100 - hpOf(f, 'z1');
      await withDice(0.5, async () => { await (weapon === sword ? plainSwing('z1') : swingAt('z1', bow)); });
      const second = 100 - hpOf(f, 'z1') - first;
      f.teardown();
      return [first, second];
    };
    assert.deepStrictEqual(await hit(11, sword), [8 + 5, 8 + 5], 'Longsword 5 + Str 3 + 1d8 (5), each hit');
    assert.deepStrictEqual(await hit(10, sword), [8, 8]);
    const [shot] = await hit(11, bow);
    assert.strictEqual(shot, 4 + 3, 'Shortbow 1d6 (4) + Dex 3, no Radiant');
    await as('Paladin', 10, { spells: [] });
    const ten = measureHero(await sheet()).dpr;
    await as('Paladin', 11, { spells: [] });
    assert.ok(measureHero(await sheet()).dpr >= ten + 2 * 4.5 * 0.99, 'two swings × 4.5');
  });

  // ── Ranger (Hunter): Superior Hunter's Prey ──
  check('Superior Hunter\'s Prey: a Hunter 11 hit on her marked z1 also deals the mark\'s 1d6 to z2 within 30 ft; once a turn; Hunter 10 none', async () => {
    const hunt = async (level: number) => {
      await as('Ranger', level, { subclass: 'Hunter' });
      const f = myTurn({ z1: { gx: 3, gy: 5 }, z2: { gx: 6, gy: 5 } });
      buildPlayerParticipant(SLUG, 'Aria', await sheet(), false);
      await castAt("Hunter's Mark", ['z1'], 1);
      f.aria.refillResources();
      const r = replyToOffers('z2');
      await withDice(0.5, () => plainSwing('z1'));
      const z2 = 100 - hpOf(f, 'z2');
      const offers = r.offers.length;
      f.aria.actionsRemaining++;
      await withDice(0.5, () => plainSwing('z1'));
      r.stop();
      const out = { z2, z2After: 100 - hpOf(f, 'z2'), offersFirst: offers, offersAll: r.offers.length };
      f.teardown();
      return out;
    };
    const eleven = await hunt(11);
    assert.strictEqual(eleven.z2, 4, '1d6 (4) Force to z2');
    assert.strictEqual(eleven.z2After, 4, 'not again this turn');
    assert.strictEqual(eleven.offersAll, eleven.offersFirst, 'no second offer');
    assert.strictEqual((await hunt(10)).z2, 0, 'Hunter 10');
  });

  // ── Rogue: Improved Cunning Strike ──
  check('Improved Cunning Strike: a Rogue 11 picks two effects (Trip, then Withdraw) for 2d6 of her Sneak Attack; Rogue 10 gets one', async () => {
    const strike = async (level: number) => {
      await as('Rogue', level, { inventory: [rapier] as never, equipment: { mainHand: 'rapier' } });
      const f = myTurn({ z1: { gx: 3, gy: 5 } }, true);
      dungeon.positions!.Bex = { gx: 4, gy: 5 }; // beside z1: Sneak Attack
      registerPassiveClassHooks(getStateEngine(SLUG), ARIA, await sheet());
      const r = answerInOrder(['Cunning Strike: Trip', 'Cunning Strike: Withdraw']);
      await withDice(0.5, () => plainSwing('z1', rapier)); // a hit; z1's Dex 1 still fails Trip's save (6 vs 15)
      await sleep(500);
      r.stop();
      const out = { offers: r.offers.length, prone: conditionsOf(f, 'z1').includes('Prone'), withdraw: f.aria.freeMoveFt > 0 };
      f.teardown();
      return out;
    };
    assert.deepStrictEqual(await strike(11), { offers: 2, prone: true, withdraw: true });
    assert.deepStrictEqual(await strike(10), { offers: 1, prone: true, withdraw: false });
  });

  // ── The rest at 11 ──
  check('Mystic Arcanum (6th) at Warlock 11; 6th-level slots for full casters; the Martial Arts die is a d10', async () => {
    assert.ok(levelGains('Warlock', 11).choices.some(c => c.kind === 'spell' && c.spellLevel === 6), JSON.stringify(levelGains('Warlock', 11).choices));
    assert.strictEqual(spellSlotTable({ class: 'Wizard', level: 11, classes: [{ class: 'Wizard', level: 11 }] } as Character).slots[5], 1);
    assert.strictEqual(martialArtsDie(11), '1d10');
  });
});
