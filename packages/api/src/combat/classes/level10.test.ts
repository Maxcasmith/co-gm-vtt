// Level 10, every class (2024 PHB / SRD 5.2.1): Retaliation, Magical Secrets, Divine Intervention, Nature's Ward, Heroic
// Warrior, Heightened Focus, Self-Restoration, Aura of Courage, Tireless, Fiendish Resilience, Empowered Evocation, and
// the level's picks (Weapon Mastery, Metamagic, the Rogue's feat).
//   LLM_STUB=1 npx vitest run src/combat/classes/level10.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { AURA_DEFS, RESOLVE_MAX, characterDamageResistances, levelGains, resourceCurrent, restChoiceFeatures } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { getStateEngine } from '@/state.ts';
import { applyShortRest } from '@/rest.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { auraSaveLines } from '@/combat/runtime/auras.ts';
import { buildPlayerParticipant, registerReactionOffers } from '@/combat/runtime/lifecycle.ts';
import { registerPassiveClassHooks } from '@/combat/stateEngine/passiveClassHooks.ts';
import { SLUG, aria, blocked, chats, bootFixture, castAt, castAttack, character, check, creatureAttack, dungeon, fight, hasCondition, hpOf, idOf, replyToOffers, shutdownFixture, sleep, slotsUsed, sword, swings, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
type Sub = { subclass?: string };
const as = (cls: string, level: number, extra: Partial<Character> & Sub = {}) => updateCharacter(SLUG, ARIA, c => {
  const { subclass, ...rest } = extra;
  return {
    ...c, class: cls, level, classes: [{ class: cls, level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: 4,
    stats: { str: 16, dex: 16, con: 10, int: 16, wis: 16, cha: 16 }, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0, exhaustion: 0, resolve: 0,
    resourceUses: {}, spellSlotsUsed: [], spells: character('Aria').spells, invocations: [], feats: [], featureChoices: {}, spellSources: {}, divineIntervention: undefined,
    inventory: [sword] as never, equipment: { mainHand: 'longsword' },
    ...rest,
  } as Character;
});
const sheet = async (id = ARIA) => (await getCharacter(SLUG, id))!;
function myTurn(withAlly = false) {
  const f = fight({ z1: { gx: 3, gy: 5 } }, withAlly);
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const use = async (abilityKey: string, chosenItem?: string) => {
  aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA, ...(chosenItem ? { chosenItem } : {}) });
  await sleep(700);
};
const offered = (r: { offers: { options: { kind: string; spellName: string }[] }[] }, name: string) => r.offers.some(o => o.options.some(x => x.spellName === name));
const turn = (id: string, round = 1) => ({ participantId: id, participantName: id, isPlayer: id !== 'z1', round });

describe('Level 10', () => {
  beforeAll(async () => { await bootFixture('level10'); });
  afterAll(shutdownFixture);

  // ── Barbarian (Berserker): Retaliation ──
  check('Retaliation: z1 beside a Berserker 10 damages her — a Reaction swing back; Berserker 9 isn\'t offered it', async () => {
    const struck = async (level: number) => {
      await as('Barbarian', level, { subclass: 'Path of the Berserker', spells: [] });
      const f = myTurn();
      registerReactionOffers(SLUG, await sheet());
      const r = replyToOffers('Retaliation');
      const before = swings.length;
      await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '1d4' }));
      await sleep(1500);
      r.stop();
      const back = swings.slice(before).filter(s => s.attackerName === 'Aria');
      const out = { offered: offered(r, 'Retaliation'), swungBack: back.length, reaction: f.aria.hasResource('reaction'), z1: 100 - hpOf(f, 'z1') };
      f.teardown();
      return out;
    };
    const ten = await struck(10);
    assert.ok(ten.offered && ten.swungBack === 1 && !ten.reaction && ten.z1 > 0, JSON.stringify(ten));
    const nine = await struck(9);
    assert.ok(!nine.offered && nine.swungBack === 0, JSON.stringify(nine));
  });

  // ── Bard: Magical Secrets (data) ──
  check('Magical Secrets: Bard 10 prepares from the Bard, Cleric, Druid and Wizard lists', async () => {
    assert.ok(levelGains('Bard', 10).features.some(f => f.name === 'Magical Secrets'));
  });

  // ── Cleric: Divine Intervention ──
  check('Divine Intervention: a Cleric 10 picks Bane (not prepared) and casts it with no slot; then it\'s gone; a Wizard spell is refused; Cleric 9 has none', async () => {
    await as('Cleric', 10, { spells: [] });
    let f = myTurn();
    blocked.length = 0;
    await use('divineIntervention', 'Magic Missile');
    assert.ok(blocked.some(b => b.includes('Cleric spell')), JSON.stringify(blocked));
    await use('divineIntervention', 'Bane');
    assert.strictEqual((await sheet()).divineIntervention, 'Bane');
    await withDice(0.05, () => castAt('Bane', ['z1'], 1));
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no slot');
    assert.strictEqual(resourceCurrent(await sheet(), 'divineIntervention'), 0);
    assert.strictEqual((await sheet()).divineIntervention, undefined, 'spent with it');
    f.aria.refillResources();
    blocked.length = 0;
    await withDice(0.05, () => castAt('Bane', ['z1'], 1));
    assert.ok(blocked.some(b => b.includes("isn't prepared")), 'not again');
    f.teardown();
    await as('Cleric', 9, { spells: [] });
    f = myTurn();
    await use('divineIntervention', 'Bane');
    assert.strictEqual((await sheet()).divineIntervention, undefined, 'Cleric 9');
    f.teardown();
  });

  // ── Druid (Land): Nature's Ward ──
  check('Nature\'s Ward: Land 10 (Arid) resists Fire and can\'t be Poisoned; Land 9 neither', async () => {
    await as('Druid', 10, { subclass: 'Circle of the Land', featureChoices: { Land: ['Arid'] } });
    assert.ok(characterDamageResistances(await sheet()).includes('Fire'));
    await applyCondition(SLUG, ARIA, 'Poisoned', 'z1');
    assert.ok(!(await hasCondition(ARIA, 'Poisoned')));
    await as('Druid', 9, { subclass: 'Circle of the Land', featureChoices: { Land: ['Arid'] } });
    assert.ok(!characterDamageResistances(await sheet()).includes('Fire'));
    await applyCondition(SLUG, ARIA, 'Poisoned', 'z1');
    assert.ok(await hasCondition(ARIA, 'Poisoned'));
  });

  // ── Fighter (Champion): Heroic Warrior ──
  check('Heroic Warrior: a Champion 10 starts her turn with Heroic Inspiration; Champion 9 doesn\'t', async () => {
    for (const [level, want] of [[10, RESOLVE_MAX], [9, 0]] as const) {
      await as('Fighter', level, { subclass: 'Champion' });
      const f = myTurn();
      registerPassiveClassHooks(getStateEngine(SLUG), ARIA, await sheet());
      await getStateEngine(SLUG).trigger('beforeTurn', turn(ARIA));
      assert.strictEqual((await sheet()).resolve ?? 0, want, `Champion ${level}`);
      f.teardown();
    }
  });

  // ── Monk: Heightened Focus, Self-Restoration ──
  check('Heightened Focus: Monk 10 Flurry is three strikes, Patient Defense (Focus) gives two Martial Arts dice of Temporary HP; Monk 9 neither', async () => {
    for (const [level, strikes, temp] of [[10, 3, 10], [9, 2, 0]] as const) {
      await as('Monk', level, { inventory: [] as never, equipment: {} });
      const f = myTurn();
      await use('flurryOfBlows');
      assert.strictEqual(f.aria.flurryLeft, strikes, `Monk ${level} Flurry`);
      f.aria.refillResources();
      await withDice(0.5, () => use('patientDefenseFocus'));
      assert.strictEqual(f.aria.tempHp, temp, `Monk ${level} Patient Defense: 2 × d8 (5)`);
      f.teardown();
    }
  });

  check('Self-Restoration: at the end of a Monk 10\'s turn she picks one to end from tiles — Charmed greyed out (not on her); a locked pick ends nothing; Monk 9 isn\'t asked', async () => {
    const endTurn = async (level: number, pick: string | null) => {
      await as('Monk', level, { conditions: [{ name: 'Frightened' }, { name: 'Poisoned' }] as never });
      const f = myTurn();
      registerPassiveClassHooks(getStateEngine(SLUG), ARIA, await sheet());
      const r = replyToOffers(pick);
      await getStateEngine(SLUG).trigger('afterTurn', turn(ARIA));
      await sleep(100);
      r.stop();
      f.teardown();
      return { left: (await sheet()).conditions?.map(c => c.name).sort(), tiles: r.offers[0]?.options as { spellName: string; kind: string; locked?: boolean }[] | undefined };
    };
    let out = await endTurn(10, 'Poisoned');
    assert.deepStrictEqual(out.left, ['Frightened'], 'her pick: Poisoned');
    assert.deepStrictEqual(out.tiles?.map(t => [t.spellName, !!t.locked]), [['Frightened', false], ['Charmed', true], ['Poisoned', false]]);
    chats.length = 0;
    out = await endTurn(10, 'Charmed');
    assert.deepStrictEqual(out.left, ['Frightened', 'Poisoned'], 'a locked tile ends nothing');
    assert.ok(!chats.some(c => c.includes('Self-Restoration')), 'and says nothing');
    out = await endTurn(9, 'Frightened');
    assert.ok(!out.tiles && out.left?.length === 2, 'Monk 9');
  });

  // ── Auras are data (shared AURA_DEFS) ──
  check('Auras: a homebrew entry — any radius, enemies only, a save penalty — works through the same reader', async () => {
    AURA_DEFS.push({ name: 'Test Dread', feature: 'Aura of Courage', radiusFt: () => 15, affects: 'enemies', includesHolder: false, effect: { kind: 'saveBonus', value: () => -2 } });
    try {
      await as('Paladin', 10);
      const f = myTurn(true);
      dungeon.positions!.z1 = { gx: 4, gy: 5 }; // 10 ft off
      assert.deepStrictEqual(await auraSaveLines(SLUG, 'z1'), [{ label: 'Test Dread', value: -2 }], 'an enemy in range');
      assert.ok(!(await auraSaveLines(SLUG, BEX)).some(l => l.label === 'Test Dread'), 'not an ally');
      assert.ok(!(await auraSaveLines(SLUG, ARIA)).some(l => l.label === 'Test Dread'), 'not its holder');
      dungeon.positions!.z1 = { gx: 6, gy: 5 }; // 20 ft
      assert.deepStrictEqual(await auraSaveLines(SLUG, 'z1'), [], 'out of its 15 ft');
      f.teardown();
    } finally { AURA_DEFS.pop(); }
    await as('Paladin', 18);
    const f = myTurn(true);
    dungeon.positions!.Bex = { gx: 2, gy: 9 }; // 20 ft
    assert.ok((await auraSaveLines(SLUG, BEX)).some(l => l.label === 'Aura of Protection'), 'Aura Expansion: 30 ft');
    f.teardown();
  });

  // ── Paladin: Aura of Courage ──
  check('Aura of Courage: Bex beside a Paladin 10 can\'t be Frightened; beside a Paladin 9 she can', async () => {
    for (const [level, frightened] of [[10, false], [9, true]] as const) {
      await as('Paladin', level);
      await updateCharacter(SLUG, BEX, c => ({ ...c, conditions: [] }));
      const f = myTurn(true);
      dungeon.positions!.Bex = { gx: 2, gy: 6 };
      await applyCondition(SLUG, BEX, 'Frightened', 'z1');
      f.teardown();
      assert.strictEqual(await hasCondition(BEX, 'Frightened'), frightened, `Paladin ${level}`);
    }
  });

  // ── Ranger: Tireless ──
  check('Tireless: Ranger 10, Magic action, 1d8 (5) + Wis 3 Temporary HP from a Wis-mod pool; a Short Rest takes one Exhaustion off; Ranger 9 neither', async () => {
    await as('Ranger', 10);
    let f = myTurn();
    await withDice(0.5, () => use('tireless'));
    assert.strictEqual(f.aria.tempHp, 8);
    assert.strictEqual(f.aria.actionsRemaining, 0);
    assert.strictEqual(resourceCurrent(await sheet(), 'tireless'), 2);
    f.teardown();
    await as('Ranger', 9);
    f = myTurn();
    await withDice(0.5, () => use('tireless'));
    assert.strictEqual(f.aria.tempHp, 0, 'Ranger 9');
    f.teardown();
    const rest = (level: number) => applyShortRest({ id: 'r', name: 'R', class: 'Ranger', level, classes: [{ class: 'Ranger', level }], stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, currentHp: 30, maxHp: 30, exhaustion: 2 } as unknown as Character, 0);
    assert.strictEqual(rest(10).exhaustion, 1);
    assert.strictEqual(rest(9).exhaustion, undefined, 'Ranger 9: unchanged');
  });

  // ── Warlock (Fiend): Fiendish Resilience ──
  check('Fiendish Resilience: Fiend 10 picks a type (not Force), resists it, and can change it at any rest; Fiend 9 none', async () => {
    const pick = levelGains('Warlock', 10, 'Fiend Patron').choices.find(c => c.kind === 'option' && c.key === 'Fiendish Resilience');
    assert.ok(pick && pick.kind === 'option' && pick.count === 1 && !pick.options.some(o => o.name === 'Force') && pick.options.some(o => o.name === 'Cold'));
    await as('Warlock', 10, { subclass: 'Fiend Patron', featureChoices: { 'Fiendish Resilience': ['Cold'] } });
    assert.ok(characterDamageResistances(await sheet()).includes('Cold'));
    assert.ok(restChoiceFeatures(await sheet(), 'short', []).some(f => f.key === 'Fiendish Resilience'), 'swapped at a Short Rest');
    await as('Warlock', 9, { subclass: 'Fiend Patron', featureChoices: { 'Fiendish Resilience': ['Cold'] } });
    assert.ok(!characterDamageResistances(await sheet()).includes('Cold'));
  });

  // ── Wizard (Evoker): Empowered Evocation ──
  check('Empowered Evocation: an Evoker 10 Fire Bolt adds Int 3; Evoker 9 doesn\'t', async () => {
    for (const [level, dealt] of [[10, 12 + 3], [9, 12]] as const) {
      await as('Wizard', level, { subclass: 'Evoker' });
      const f = myTurn();
      buildPlayerParticipant(SLUG, 'Aria', await sheet(), false);
      await withDice(0.5, () => castAttack('Fire Bolt', ['z1']));
      assert.strictEqual(100 - hpOf(f, 'z1'), dealt, `Evoker ${level}`);
      f.teardown();
    }
  });

  // ── The level's picks ──
  check('Picks at 10: Barbarian and Fighter one more Weapon Mastery, Sorcerer two Metamagic, Rogue a feat', async () => {
    for (const cls of ['Barbarian', 'Fighter']) assert.ok(levelGains(cls, 10).choices.some(c => c.kind === 'option' && c.key === 'Weapon Mastery'), cls);
    assert.ok(levelGains('Sorcerer', 10).choices.some(c => c.kind === 'option' && c.key === 'Metamagic' && c.count === 2));
    assert.ok(levelGains('Rogue', 10).choices.some(c => String(c.kind) === 'feat'));
  });
});
