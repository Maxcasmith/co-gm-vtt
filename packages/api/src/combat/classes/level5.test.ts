// Level 5, every class (2024 PHB / SRD 5.2.1). Extra Attack (Barbarian, Fighter, Monk, Paladin, Ranger; Thirsting Blade
// for a Warlock's pact weapon) and the level's own features, a block per class.
//   LLM_STUB=1 npx vitest run src/combat/classes/level5.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { ChainMail, FEATURE_SPELLS, abilityChoices, ABILITY_DEFS, attacksPerAction, resourceCurrent, speedFt } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { measureHero } from '@/dungeon/bossBudget.ts';
import { getStateEngine, playerSocketIds } from '@/state.ts';
import { applyShortRest } from '@/rest.ts';
import { runManoeuvres } from '@/combat/tactics/executionLoop.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { resolvePlayerAttack } from '@/socketHandlers/combat.ts';
import { registerReactionOffers } from '@/combat/runtime/lifecycle.ts';
import { DamageResistanceHook } from '@/combat/stateEngine/hooks/DamageResistanceHook.ts';
import { registerPassiveClassHooks } from '@/combat/stateEngine/passiveClassHooks.ts';
import { unarmedStrikeFor } from 'shared';
import { SLUG, answerReaction, aria, cast, bladeSwing, creatureAttack, blocked, bootFixture, check, conditionsOf, dungeon, fight, granted, hpOf, idOf, plainSwing, replyToOffers, shutdownFixture, speedOf, sleep, sword, swings, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const as = (cls: string, level: number, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: cls, level, classes: [{ class: cls, level }], proficiencyBonus: level >= 5 ? 3 : 2, stats: { ...c.stats, str: 16 },
  conditions: [], currentHp: 40, maxHp: 40, tempHp: 0, resourceUses: {}, invocations: [], feats: [], featureChoices: {}, inventory: [sword] as never, equipment: { mainHand: 'longsword' },
  ...extra,
}) as Character);
/** Aria's turn, z1 beside her (AC 8, 100 HP). */
function myTurn() {
  const f = fight({ z1: { gx: 3, gy: 5 } });
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const sheet = async () => (await getCharacter(SLUG, ARIA))!;
const use = async (abilityKey: string, chosenItem?: string, targetId = ARIA) => {
  aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId, ...(chosenItem ? { chosenItem } : {}) });
  await sleep(700);
};
/** Swings until one is refused; how many landed a roll. */
async function swingsAllowed(n = 4) {
  const before = swings.length;
  for (let i = 0; i < n; i++) await withDice(0.5, () => plainSwing('z1'));
  return swings.length - before;
}

describe('Level 5', () => {
  beforeAll(async () => { await bootFixture('level5'); });
  afterAll(shutdownFixture);

  // ── Extra Attack ──
  check('Extra Attack: a Fighter 5 attacks twice on one Attack action, then is refused; a Fighter 4 once', async () => {
    await as('Fighter', 5);
    let f = myTurn();
    assert.strictEqual(await swingsAllowed(), 2);
    assert.strictEqual(f.aria.actionsRemaining, 0);
    assert.strictEqual(f.aria.attacksLeft, 0);
    assert.ok(blocked.some(r => r.includes('No action left')), 'the third is refused');
    f.teardown();
    await as('Fighter', 4);
    f = myTurn();
    assert.strictEqual(await swingsAllowed(), 1);
    f.teardown();
  });

  check('Extra Attack: every class that has it at 5 (Barbarian, Monk, Paladin, Ranger); Two Extra Attacks at Fighter 11 = 3; two classes\' don\'t add up', async () => {
    for (const cls of ['Barbarian', 'Monk', 'Paladin', 'Ranger']) {
      await as(cls, 5);
      const f = myTurn();
      assert.strictEqual(await swingsAllowed(), 2, cls);
      f.teardown();
    }
    await as('Fighter', 11);
    let f = myTurn();
    assert.strictEqual(await swingsAllowed(), 3, 'Fighter 11');
    f.teardown();
    await as('Fighter', 10, { classes: [{ class: 'Fighter', level: 5 }, { class: 'Ranger', level: 5 }] });
    f = myTurn();
    assert.strictEqual(await swingsAllowed(), 2, 'Fighter 5 / Ranger 5');
    f.teardown();
    assert.strictEqual(attacksPerAction({ class: 'Fighter', level: 20, classes: [{ class: 'Fighter', level: 20 }] }), 4);
    assert.strictEqual(attacksPerAction({ class: 'Wizard', level: 5, classes: [{ class: 'Wizard', level: 5 }] }), 1);
  });

  check('Extra Attack: Action Surge brings a second Attack action — four swings at Fighter 5', async () => {
    await as('Fighter', 5);
    const f = myTurn();
    assert.strictEqual(await swingsAllowed(2), 2);
    f.aria.actionsRemaining++; // what Action Surge does (combatAbility grantsAction)
    assert.strictEqual(await swingsAllowed(), 2, 'the new action has its own two');
    f.teardown();
  });

  check('Extra Attack: Booming Blade is the Magic action — a whole action, no second attack after it', async () => {
    await as('Fighter', 5, { spells: ['Booming Blade'] });
    const f = myTurn();
    await withDice(0.5, () => bladeSwing('Booming Blade', 'z1'));
    assert.strictEqual(f.aria.attacksLeft, 0);
    assert.strictEqual(await swingsAllowed(1), 0, 'nothing left');
    f.teardown();
  });

  check('Extra Attack: a Grapple replaces one of the attacks — swing, then grapple, on one action', async () => {
    await as('Fighter', 5, { inventory: [sword] as never, equipment: { mainHand: 'longsword' } });
    const f = myTurn();
    assert.strictEqual(await swingsAllowed(1), 1);
    await withDice(0.05, async () => { // z1 saves on a 2
      aria.emit('combat:attack', { attackerId: ARIA, attackerName: 'Aria', targetId: 'z1', weapon: { id: 'unarmed-strike', name: 'Unarmed Strike' }, actionType: 'action', unarmedMode: 'grapple' });
      await sleep(1500);
    });
    assert.strictEqual(f.aria.attacksLeft, 0, 'the second attack went on the grapple');
    assert.ok(f.z['z1']!.creature!.conditions.some(c => c.name === 'Grappled'), 'and it took');
    f.teardown();
  });

  check('Thirsting Blade: two attacks with the pact weapon, one with any other; no invocation, one', async () => {
    const pact = { ...sword, id: 'pact-sword', name: 'Pact Longsword' };
    const pactLock = (invocations: string[]) => as('Warlock', 5, { invocations, inventory: [sword, pact] as never, equipment: { mainHand: 'pact-sword' }, pactWeapon: { itemId: 'pact-sword', conjured: true } });
    await pactLock(['Pact of the Blade', 'Thirsting Blade']);
    let f = myTurn();
    const before = swings.length;
    for (let i = 0; i < 3; i++) await withDice(0.5, () => plainSwing('z1', pact));
    assert.strictEqual(swings.length - before, 2);
    f.teardown();
    f = myTurn();
    assert.strictEqual(await swingsAllowed(), 1, 'a plain longsword');
    f.teardown();
    f = myTurn();
    const b1 = swings.length;
    await withDice(0.5, () => plainSwing('z1', pact));
    await withDice(0.5, () => plainSwing('z1', sword));
    assert.strictEqual(swings.length - b1, 1, 'the extra attack is the pact weapon\'s: not a longsword after it');
    f.teardown();
    await pactLock(['Pact of the Blade']);
    f = myTurn();
    const b2 = swings.length;
    for (let i = 0; i < 2; i++) await withDice(0.5, () => plainSwing('z1', pact));
    assert.strictEqual(swings.length - b2, 1, 'no Thirsting Blade');
    f.teardown();
    assert.strictEqual(attacksPerAction({ class: 'Warlock', level: 12, classes: [{ class: 'Warlock', level: 12 }], invocations: ['Thirsting Blade', 'Devouring Blade'], pactWeapon: { itemId: 'p', conjured: true } }, 'p'), 3);
  });

  check('Extra Attack: an AI-run Fighter 5 swings twice in its turn', async () => {
    await as('Fighter', 5, {
      tactics: [{ id: 'm', name: 'Strike', defaultTarget: { strategy: 'closestEnemy' }, root: { id: 'g', type: 'group', condition: { kind: 'always' }, children: [
        { id: 'a', type: 'directive', kind: 'attackWithWeapon' },
      ] } }] as never,
    });
    const f = myTurn();
    const char = (await getCharacter(SLUG, ARIA))!;
    const before = swings.length;
    await withDice(0.5, () => runManoeuvres(SLUG, f.aria, char, { cid: SLUG, actor: f.aria, positions: dungeon.positions!, allParticipants: f.enc.turnOrder, round: 1 }));
    await sleep(500);
    assert.strictEqual(swings.length - before, 2);
    f.teardown();
  });

  check('Extra Attack: measureHero counts the second swing; a weaponless Monk 5 two Martial Arts strikes', async () => {
    await as('Fighter', 4);
    const four = measureHero((await getCharacter(SLUG, ARIA))!);
    await as('Fighter', 5);
    const five = measureHero((await getCharacter(SLUG, ARIA))!);
    assert.ok(five.dpr > four.dpr * 1.6, `${five.dpr} vs ${four.dpr}`);
    await as('Monk', 5, { inventory: [] as never, equipment: {}, stats: { str: 10, dex: 16, con: 10, int: 10, wis: 14, cha: 10 } });
    const monk = measureHero((await getCharacter(SLUG, ARIA))!);
    // 2 × (d8 4.5 + Dex 3) + the bonus strike 7.5 + Flurry's share.
    assert.ok(monk.dpr >= 2 * 7.5 + 7.5, String(monk.dpr));
  });

  check('measureHero counts a caster’s slots: a Wizard 5 who knows Fireball deals more a round than one who only has cantrips', async () => {
    await as('Wizard', 5, { spells: ['Fire Bolt'] });
    const cantrips = measureHero((await getCharacter(SLUG, ARIA))!);
    await as('Wizard', 5, { spells: ['Fire Bolt', 'Fireball'] });
    const fireball = measureHero((await getCharacter(SLUG, ARIA))!);
    assert.ok(fireball.dpr > cantrips.dpr + 2, `${fireball.dpr} vs ${cantrips.dpr}`);
  });

  // ── Barbarian: Fast Movement ──
  check('Fast Movement: a Barbarian 5 is +10 ft out of Heavy armor (in Medium too); none in Chain Mail; none at 4', async () => {
    const barb = (level: number, extra: Partial<Character> = {}) => ({ class: 'Barbarian', level, classes: [{ class: 'Barbarian', level }], speed: 30, inventory: [], equipment: {}, ...extra }) as unknown as Character;
    assert.strictEqual(speedFt(barb(5)), 40);
    assert.strictEqual(speedFt(barb(4)), 30);
    const chain = new ChainMail({ id: 'chain' });
    assert.strictEqual(speedFt(barb(5, { inventory: [chain] as never, equipment: { body: 'chain' } })), 30, 'Heavy armor');
    const hide = { id: 'hide', name: 'Hide Armor', type: 'armor', armorType: 'medium', acBonus: 12, quantity: 1 };
    assert.strictEqual(speedFt(barb(5, { inventory: [hide] as never, equipment: { body: 'hide' } })), 40, 'Medium armor is fine');
    assert.strictEqual(speedFt(barb(6, { classes: [{ class: 'Fighter', level: 1 }, { class: 'Barbarian', level: 5 }], exhaustion: 1 } as never)), 35, 'multiclass, after Exhaustion');
  });

  // ── Bard: Font of Inspiration, d8 ──
  check('Bardic Inspiration: an ally gets a d8 from a Bard 5 (d6 at 4)', async () => {
    for (const [level, die] of [[4, 6], [5, 8]] as const) {
      await as('Bard', level, { stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 16 } });
      const f = fight({ z1: { gx: 8, gy: 5 } }, true);
      const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
      await use('bardicInspiration', undefined, idOf('Bex'));
      const hook = getStateEngine(SLUG).getHooksOwnedBy(idOf('Bex'), 'rollModifier')[0] as unknown as { dieSize: number } | undefined;
      assert.strictEqual(hook?.dieSize, die, `Bard ${level}`);
      getStateEngine(SLUG).unregisterByOwner(idOf('Bex'));
      f.teardown();
    }
  });

  check('Font of Inspiration: a spell slot buys one Bardic Inspiration back (no action); refused when full; not at Bard 4', async () => {
    await as('Bard', 5, { stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 16 }, resourceUses: { bardicInspiration: 1 }, spellSlotsUsed: [] });
    const f = myTurn();
    assert.deepStrictEqual(abilityChoices(await sheet(), ABILITY_DEFS['fontOfInspiration']!), ['Level 1', 'Level 2', 'Level 3']);
    await use('fontOfInspiration', 'Level 2');
    let c = await sheet();
    assert.strictEqual(resourceCurrent(c, 'bardicInspiration'), 2);
    assert.strictEqual(c.spellSlotsUsed?.[1], 1, 'a level 2 slot gone');
    assert.strictEqual(f.aria.actionsRemaining, 1, 'no action');
    await use('fontOfInspiration', 'Level 1');
    await use('fontOfInspiration', 'Level 1');
    c = await sheet();
    assert.strictEqual(resourceCurrent(c, 'bardicInspiration'), 3, 'Cha 3: full');
    assert.strictEqual(c.spellSlotsUsed?.[0] ?? 0, 1, 'the last one was refused — nothing spent on a full pool');
    assert.ok(blocked.some(r => r.includes('already full')));
    f.teardown();
    await as('Bard', 4, { resourceUses: { bardicInspiration: 0 } });
    assert.ok(!(await import('shared')).ownsAbility(await sheet(), ABILITY_DEFS['fontOfInspiration']!), 'Bard 4');
  });

  // ── Druid: Wild Resurgence ──
  check('Wild Resurgence: with no Wild Shape left a slot buys one back; refused with one left; a Wild Shape use buys a level 1 slot once a Long Rest', async () => {
    await as('Druid', 5, { resourceUses: { wildShape: 1 }, spellSlotsUsed: [2] });
    const f = myTurn();
    await use('wildResurgence', 'Level 3');
    let c = await sheet();
    assert.strictEqual(resourceCurrent(c, 'wildShape'), 1, 'one left: refused');
    assert.ok(blocked.some(r => r.includes('no Wild Shape uses left')));
    await updateCharacter(SLUG, ARIA, x => ({ ...x, resourceUses: { wildShape: 0 } }));
    await use('wildResurgence', 'Level 3');
    c = await sheet();
    assert.strictEqual(resourceCurrent(c, 'wildShape'), 1);
    assert.strictEqual(c.spellSlotsUsed?.[2], 1);
    // The other way: a Wild Shape use for a spent level 1 slot.
    await use('wildResurgenceSlot');
    c = await sheet();
    assert.strictEqual(resourceCurrent(c, 'wildShape'), 0);
    assert.strictEqual(c.spellSlotsUsed?.[0], 1, 'two spent, one back');
    assert.strictEqual(resourceCurrent(c, 'wildResurgence'), 0);
    await updateCharacter(SLUG, ARIA, x => ({ ...x, resourceUses: { ...x.resourceUses, wildShape: 2 } }));
    await use('wildResurgenceSlot');
    assert.strictEqual((await sheet()).spellSlotsUsed?.[0], 1, 'once per Long Rest');
    // No spent level 1 slot: nothing to buy back, nothing spent.
    await updateCharacter(SLUG, ARIA, x => ({ ...x, resourceUses: { wildShape: 2 }, spellSlotsUsed: [] }));
    await use('wildResurgenceSlot');
    c = await sheet();
    assert.strictEqual(resourceCurrent(c, 'wildShape'), 2);
    assert.strictEqual(resourceCurrent(c, 'wildResurgence'), 1);
    f.teardown();
  });

  // ── Cleric: Sear Undead ──
  check('Sear Undead: a Cleric 5 Turning Undead deals Wis 3 d8 Radiant to each that fails, and they stay Turned; a save takes none; Cleric 4 none', async () => {
    const turn = async (level: number, roll: number, wis = 16) => {
      await as('Cleric', level, { stats: { str: 10, dex: 10, con: 10, int: 10, wis, cha: 10 }, spellSlotsUsed: [] });
      const f = fight({ z1: { gx: 4, gy: 5 }, z2: { gx: 3, gy: 6 }, h: { gx: 3, gy: 4 } }, false, {}, { types: { z1: 'Undead', z2: 'Undead', h: 'Humanoid' } });
      const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
      const spell = FEATURE_SPELLS['Turn Undead']!.build(await sheet())!;
      await withDice(roll, async () => { aria.emit('combat:spell:cast', { casterId: ARIA, casterName: 'Aria', spell, slotLevel: 0, targetIds: ['z1', 'z2', 'h'] }); await sleep(2700); });
      return f;
    };
    let f = await turn(5, 0); // every d8 a 1, every save a 1
    assert.strictEqual(hpOf(f, 'z1'), 100 - 3, '3d8 of 1s');
    assert.strictEqual(hpOf(f, 'z2'), 100 - 3, 'each Undead');
    assert.strictEqual(hpOf(f, 'h'), 100, 'not Undead');
    assert.deepStrictEqual(conditionsOf(f, 'z1').sort(), ['Frightened', 'Incapacitated'], 'the damage is part of the Turn: it stays');
    f.teardown();
    f = await turn(5, 0.999);
    assert.strictEqual(hpOf(f, 'z1'), 100, 'saved: none');
    f.teardown();
    f = await turn(4, 0);
    assert.strictEqual(hpOf(f, 'z1'), 100, 'Cleric 4');
    f.teardown();
    f = await turn(5, 0, 8);
    assert.strictEqual(hpOf(f, 'z1'), 100 - 1, 'Wis −1: still one d8');
    assert.strictEqual(FEATURE_SPELLS['Turn Undead']!.build(await sheet())!.combat?.onHit?.[0]?.scaling?.base, '1d8');
    f.teardown();
  });

  // ── Fighter: Tactical Shift ──
  check('Tactical Shift: Second Wind at Fighter 5 grants half Speed (15 ft) that steps out of reach without provoking; none at 4', async () => {
    await as('Fighter', 5, { currentHp: 20 });
    let f = myTurn();
    granted.length = 0;
    await use('secondWind');
    assert.deepStrictEqual(granted, [15]);
    assert.strictEqual(f.aria.freeMoveFt, 15);
    const before = swings.length;
    await withDice(0.5, () => checkMovementTriggers(SLUG, ARIA, 2, 5, 0, 5));
    await sleep(500);
    assert.strictEqual(swings.length, before, 'no Opportunity Attack');
    f.teardown();
    await as('Fighter', 4, { currentHp: 20 });
    f = myTurn();
    granted.length = 0;
    await use('secondWind');
    assert.deepStrictEqual(granted, []);
    assert.strictEqual(f.aria.freeMoveFt, 0);
    f.teardown();
  });

  // ── Monk: Stunning Strike ──
  const punch = (roll = 0.5) => withDice(roll, async () => {
    aria.emit('combat:attack', { attackerId: ARIA, attackerName: 'Aria', targetId: 'z1', weapon: { id: 'unarmed-strike', name: 'Unarmed Strike' }, actionType: 'action' });
    await sleep(1500);
  });
  const asMonk = (level = 5) => as('Monk', level, { stats: { str: 10, dex: 16, con: 10, int: 10, wis: 14, cha: 10 }, inventory: [] as never, equipment: {}, resourceUses: {} });
  const focus = async () => resourceCurrent(await sheet(), 'focusPoints');

  check('Stunning Strike: a Monk 5 Unarmed Strike hit, 1 Focus Point, a failed Con save — Stunned until her next turn; once a turn', async () => {
    await asMonk();
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 3, gy: 6 } });
    const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
    const r = replyToOffers('Stunning Strike');
    await punch(); // z1 Con −5 + 11 = 6 vs DC 8 + Wis 2 + 3 = 13
    assert.ok(conditionsOf(f, 'z1').includes('Stunned'));
    assert.strictEqual(await focus(), 4);
    const offered = r.offers.length;
    // z2, a fresh target beside her: still not again this turn (Extra Attack's second swing).
    await withDice(0.5, async () => {
      aria.emit('combat:attack', { attackerId: ARIA, attackerName: 'Aria', targetId: 'z2', weapon: { id: 'unarmed-strike', name: 'Unarmed Strike' }, actionType: 'action' });
      await sleep(1500);
    });
    assert.strictEqual(r.offers.length, offered, 'not again this turn');
    assert.strictEqual(await focus(), 4);
    r.stop();
    await getStateEngine(SLUG).trigger('beforeTurn', { participantId: ARIA, participantName: 'Aria', isPlayer: true, round: 2 });
    await sleep(300);
    assert.ok(!conditionsOf(f, 'z1').includes('Stunned'), 'gone at the start of her next turn');
    f.teardown();
  });

  check('Stunning Strike: a made save halves its Speed and the next attack against it has Advantage; declined costs nothing; Monk 4 and a Longsword get no offer', async () => {
    await asMonk();
    let f = myTurn();
    f.z['z1']!.creature!.stats = { ...f.z['z1']!.creature!.stats, con: 30 }; // a copy: the fixture's stat block is shared
    let r = replyToOffers('Stunning Strike');
    await punch();
    r.stop();
    assert.ok(!conditionsOf(f, 'z1').includes('Stunned'));
    assert.strictEqual(await speedOf('z1', 30), 15);
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy('z1', 'grantAdvantage'));
    f.teardown();
    await asMonk();
    f = myTurn();
    r = replyToOffers(null);
    await punch(0.05 + 0.5); // a hit
    r.stop();
    assert.ok(r.offers.some(o => o.options.some(x => x.kind === 'stunningStrike')), 'offered');
    assert.strictEqual(await focus(), 5, 'declined: nothing spent');
    f.teardown();
    for (const [what, setup] of [['Monk 4', () => asMonk(4)], ['a Longsword', () => as('Monk', 5)]] as const) {
      await setup();
      f = myTurn();
      r = replyToOffers('Stunning Strike');
      if (what === 'a Longsword') await withDice(0.5, () => plainSwing('z1')); else await punch();
      r.stop();
      assert.ok(!r.offers.some(o => o.options.some(x => x.kind === 'stunningStrike')), what);
      f.teardown();
    }
  });

  check('Stunning Strike: an AI-run monk (no player connected) strikes without asking', async () => {
    await asMonk();
    const f = myTurn();
    const sid = playerSocketIds.get(ARIA)!;
    playerSocketIds.delete(ARIA);
    try { await withDice(0.5, async () => { await resolvePlayerAttack(SLUG, { attackerId: ARIA, attackerName: 'Aria', targetId: 'z1', weapon: unarmedStrikeFor(await sheet()), actionType: 'action' }); }); } finally { playerSocketIds.set(ARIA, sid); }
    await sleep(500);
    assert.ok(conditionsOf(f, 'z1').includes('Stunned'));
    assert.strictEqual(await focus(), 4);
    f.teardown();
  });

  // ── Rogue: Uncanny Dodge ──
  const slammed = async (level: number, answer: string | null, damage = '21', extra: Partial<Character> = {}) => {
    await as('Rogue', level, extra);
    const f = myTurn();
    registerReactionOffers(SLUG, await sheet());
    const ans = answerReaction(answer as string);
    await withDice(0.5, async () => { await creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage, damageType: 'Bludgeoning', range: 5 }); await sleep(1200); });
    ans.stop();
    return { f, offers: ans.offers.filter(o => o.options.some(x => x.spellName === 'Uncanny Dodge')).length };
  };

  check('Uncanny Dodge: a Rogue 5 hit for 21 halves it to 10, spending the Reaction; declined, all 21; Rogue 4, no offer', async () => {
    let { f, offers } = await slammed(5, 'Uncanny Dodge');
    assert.strictEqual(offers, 1);
    assert.strictEqual(f.aria.currentHp, 40 - 10);
    assert.strictEqual(f.aria.reactionsRemaining, 0);
    f.teardown();
    ({ f } = await slammed(5, null));
    assert.strictEqual(f.aria.currentHp, 40 - 21);
    assert.strictEqual(f.aria.reactionsRemaining, 1, 'declined: kept');
    f.teardown();
    ({ f, offers } = await slammed(4, 'Uncanny Dodge'));
    assert.strictEqual(offers, 0);
    assert.strictEqual(f.aria.currentHp, 40 - 21);
    f.teardown();
  });

  check('Uncanny Dodge: halved before Resistance — 21 → 10 → 5 with Bludgeoning Resistance; no offer with the Reaction spent', async () => {
    getStateEngine(SLUG).register(new DamageResistanceHook({ id: 'test-resist', ownerId: ARIA, source: 'test', kind: 'damageResistance', damageType: 'Bludgeoning', mode: 'resistance' }));
    let { f } = await slammed(5, 'Uncanny Dodge');
    assert.strictEqual(f.aria.currentHp, 40 - 5);
    f.teardown();
    await as('Rogue', 5);
    f = myTurn();
    registerReactionOffers(SLUG, await sheet());
    f.aria.trySpend('reaction');
    const ans = answerReaction('Uncanny Dodge');
    await withDice(0.5, async () => { await creatureAttack(f, 'z1', { name: 'Slam', bonus: 20, damage: '21', damageType: 'Bludgeoning', range: 5 }); await sleep(1200); });
    ans.stop();
    assert.ok(!ans.offers.some(o => o.options.some(x => x.spellName === 'Uncanny Dodge')));
    f.teardown();
  });

  check('Uncanny Dodge: a hit of two damage types is one hit — one offer, halved whole, then only the Fire resisted', async () => {
    await as('Rogue', 5);
    const f = myTurn();
    registerReactionOffers(SLUG, await sheet());
    getStateEngine(SLUG).register(new DamageResistanceHook({ id: 'test-resist-fire', ownerId: ARIA, source: 'test', kind: 'damageResistance', damageType: 'Fire', mode: 'resistance' }));
    const ans = answerReaction('Uncanny Dodge');
    const before = swings.length;
    await withDice(0.5, async () => { await creatureAttack(f, 'z1', { name: 'Brand', bonus: 20, damage: '12', damageType: 'Slashing', extra: [{ damage: '8', damageType: 'Fire' }], range: 5 }); await sleep(1200); });
    ans.stop();
    assert.strictEqual(ans.offers.filter(o => o.options.some(x => x.spellName === 'Uncanny Dodge')).length, 1);
    assert.strictEqual(f.aria.currentHp, 40 - (6 + 2), '20 halved to 6 slashing and 4 fire, the fire halved again');
    const hit = swings.slice(before).at(-1) as unknown as { damage: number; damageRoll: number; extraDamage: unknown; dealt: unknown };
    assert.deepStrictEqual([hit.damage, hit.damageRoll, hit.extraDamage, hit.dealt], [8, 12, [{ damageType: 'Fire', formula: '8', roll: 8 }], [{ amount: 6, damageType: 'Slashing' }, { amount: 2, damageType: 'Fire' }]]);
    f.teardown();
  });

  // ── Rogue: Cunning Strike ──
  const dagger = { ...sword, id: 'dagger', name: 'Dagger', damage: '1d4', damageType: 'Piercing', isFinesse: true, properties: ['finesse', 'light', 'thrown'] };
  /** A Rogue's dagger hit on z1 with Bex beside it (Sneak Attack), answering the Cunning Strike offer with `answer`. */
  const sneak = async (level: number, answer: string | null, extra: Partial<Character> = {}) => {
    await as('Rogue', level, { stats: { str: 10, dex: 16, con: 10, int: 10, wis: 10, cha: 10 }, inventory: [dagger] as never, equipment: { mainHand: 'dagger' }, ...extra });
    const f = fight({ z1: { gx: 3, gy: 5 } }, true);
    const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
    registerPassiveClassHooks(getStateEngine(SLUG), ARIA, await sheet());
    const r = replyToOffers(answer);
    await withDice(0.5, () => plainSwing('z1', dagger as typeof sword));
    r.stop();
    const offered = r.offers.flatMap(o => o.options).filter(o => o.kind === 'cunningStrike').map(o => o.spellName);
    return { f, offered, dealt: 100 - hpOf(f, 'z1') };
  };

  check('Cunning Strike: Trip forgoes 1d6 of a Rogue 5\'s 3d6 — 4 less damage, and z1 fails Dex and falls Prone; declined, all 3d6', async () => {
    let { f, offered, dealt } = await sneak(5, null);
    assert.deepStrictEqual(offered, ['Cunning Strike: Trip', 'Cunning Strike: Withdraw'], 'no Poisoner\'s Kit: no Poison');
    const full = dealt;
    f.teardown();
    ({ f, dealt } = await sneak(5, 'Cunning Strike: Trip'));
    assert.strictEqual(dealt, full - 4, 'a d6 of 4 gone');
    assert.ok(conditionsOf(f, 'z1').includes('Prone'));
    f.teardown();
  });

  check('Cunning Strike: Poison needs a Poisoner\'s Kit — Con save or Poisoned; Withdraw grants 15 ft that won\'t provoke; Rogue 4 is never asked', async () => {
    const kit = { id: 'pk', name: "Poisoner's Kit", quantity: 1, cost: 50, weight: 2 };
    let { f, offered } = await sneak(5, 'Cunning Strike: Poison', { inventory: [dagger, kit] as never });
    assert.ok(offered.includes('Cunning Strike: Poison'));
    assert.ok(conditionsOf(f, 'z1').includes('Poisoned'));
    f.teardown();
    granted.length = 0;
    ({ f } = await sneak(5, 'Cunning Strike: Withdraw'));
    assert.deepStrictEqual(granted, [15]);
    assert.strictEqual(f.aria.freeMoveFt, 15);
    f.teardown();
    ({ f, offered } = await sneak(4, 'Cunning Strike: Trip'));
    assert.deepStrictEqual(offered, []);
    assert.ok(!conditionsOf(f, 'z1').includes('Prone'));
    f.teardown();
  });

  // ── Paladin: Faithful Steed ──
  check('Faithful Steed: a Paladin 5 casts Find Steed once without a slot, then on a slot; always prepared', async () => {
    await as('Paladin', 5, { spells: ['Find Steed'], spellSources: { 'Find Steed': 'Faithful Steed' }, spellSlotsUsed: [], stats: { str: 16, dex: 10, con: 10, int: 10, wis: 10, cha: 14 } });
    const f = myTurn();
    await cast('Find Steed', []);
    let c = await sheet();
    assert.strictEqual(resourceCurrent(c, 'faithfulSteed'), 0);
    assert.deepStrictEqual(c.spellSlotsUsed?.filter(Boolean) ?? [], [], 'no slot');
    f.aria.refillResources();
    await cast('Find Steed', []);
    c = await sheet();
    assert.strictEqual(c.spellSlotsUsed?.[1], 1, 'the second on a level 2 slot');
    f.teardown();
  });

  // ── Sorcerer: Sorcerous Restoration ──
  check('Sorcerous Restoration: a Short Rest gives a Sorcerer 5 back 2 spent Sorcery Points, once a Long Rest; held with only 1 spent; not at 4', async () => {
    const sorc = (level: number, points: number, restored = 1) => ({ id: 's', name: 'S', class: 'Sorcerer', level, classes: [{ class: 'Sorcerer', level }], stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 16 }, currentHp: 30, maxHp: 30, resourceUses: { sorceryPoints: points, sorcerousRestoration: restored } }) as unknown as Character;
    let out = applyShortRest(sorc(5, 1), 0);
    assert.strictEqual(out.resourceUses.sorceryPoints, 3);
    assert.strictEqual(out.resourceUses.sorcerousRestoration, 0);
    out = applyShortRest(sorc(5, 1, 0), 0);
    assert.strictEqual(out.resourceUses.sorceryPoints, 1, 'used already');
    out = applyShortRest(sorc(5, 4), 0);
    assert.strictEqual(out.resourceUses.sorceryPoints, 4, 'one spent: kept for later');
    assert.strictEqual(out.resourceUses.sorcerousRestoration, 1);
    out = applyShortRest(sorc(4, 0), 0);
    assert.strictEqual(out.resourceUses.sorceryPoints, 0, 'Sorcerer 4');
  });
});
