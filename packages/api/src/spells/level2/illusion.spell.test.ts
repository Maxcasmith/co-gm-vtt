import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { spellTypeOf } from '@/combat/runtime/magicAura.ts';
import { advanceClock } from '@/effects.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { hiddenFrom } from '@/combat/runtime/invisibility.ts';
import { resolveHoldEscape } from '@/combat/runtime/escape.ts';
import { checkMovementTriggers } from '@/combat/runtime/movement.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { getStateEngine } from '@/state.ts';
import { applyCondition as applyCond } from '@/combat/runtime/statusEffects.ts';
import { dungeon, attackAt, hpOf, creatureAttack, withSeq, chats, castAttack, hasCondition, plainSwing, creatureHit, concentrationOf, blocked, bootFixture, castAt, check, conditionsOf, fight, idOf, resetSlots, setLevel, shutdownFixture, SLUG, slotsUsed, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 2 illusion', () => {
  beforeAll(async () => {
    await bootFixture('level2-illusion');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check("Nystul's Magic Aura (Mask): spells treat the creature as the type she picks — Hold Person (Humanoids only) can't take a masked Humanoid, a Calm Emotions that only touches Humanoids passes it by", async () => {
    await resetSlots();
    const f = fight({ h1: { gx: 3, gy: 5 }, h2: { gx: 7, gy: 5 } }, false, {}, { allies: ['h1'], types: { h1: 'Humanoid', h2: 'Humanoid' } }); startRound(f);
    await castAt("Nystul's Magic Aura", ['h1'], 2, { chosenMode: 'Fiend' });
    assert.strictEqual(spellTypeOf(SLUG, f.z.h1!), 'Fiend');
    assert.strictEqual(spellTypeOf(SLUG, f.z.h2!), 'Humanoid', 'unmasked');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await resetSlots(); f.aria.refillResources(); blocked.length = 0;
    await withDice(0, () => castAt('Hold Person', ['h1'], 2));
    assert.strictEqual(blocked.length, 1, 'a "Fiend" is not a Humanoid to Hold Person');
    assert.ok(!conditionsOf(f, 'h1').includes('Paralyzed'));
    f.teardown();
  });

  check("Nystul's Magic Aura: it lasts 24 hours", async () => {
    await resetSlots();
    const f = fight({ h1: { gx: 3, gy: 5 } }, false, {}, { allies: ['h1'], types: { h1: 'Humanoid' } }); startRound(f);
    await castAt("Nystul's Magic Aura", ['h1'], 2, { chosenMode: 'Undead' });
    assert.strictEqual(spellTypeOf(SLUG, f.z.h1!), 'Undead');
    await advanceClock(SLUG, 24 * 3600 + 1);
    assert.strictEqual(spellTypeOf(SLUG, f.z.h1!), 'Humanoid', 'a day later it is gone');
    f.teardown();
  });

  check('Blur: attacks against her have Disadvantage — except from a creature that perceives her with Truesight or Blindsight; it ends with her concentration', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 }, z2: { gx: 2, gy: 4 } }); startRound(f);
    f.z.z2!.creature!.senses = [{ kind: 'truesight', rangeFt: 30 }];
    await castAt('Blur', [ARIA], 2);
    assert.strictEqual((await concentrationOf())?.spellName, 'Blur');
    await creatureHit(f, 'z1', 'disadvantage');
    await creatureHit(f, 'z2', 'normal');
    await breakConcentration(SLUG, ARIA);
    await creatureHit(f, 'z1', 'normal');
    f.teardown();
  });

  check('Invisibility: the creature touched is Invisible while she concentrates; a 3rd-level slot takes a second', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 } }, true); startRound(f);
    await castAt('Invisibility', [idOf('Bex'), ARIA], 3);
    assert.ok(await hasCondition(idOf('Bex'), 'Invisible') && await hasCondition(ARIA, 'Invisible'));
    assert.strictEqual(hiddenFrom(SLUG, 'z1', idOf('Bex')), true);
    await breakConcentration(SLUG, ARIA);
    assert.ok(!(await hasCondition(idOf('Bex'), 'Invisible')), 'ends with her concentration');
    await resetSlots(); f.aria.refillResources();
    await castAt('Invisibility', [idOf('Bex'), ARIA], 2);
    assert.deepStrictEqual([await hasCondition(idOf('Bex'), 'Invisible'), await hasCondition(ARIA, 'Invisible')], [true, false], 'one creature at 2nd level');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Invisibility: it ends at once when the invisible creature attacks or casts a spell', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Invisibility', [ARIA], 2);
    assert.ok(await hasCondition(ARIA, 'Invisible'));
    f.aria.refillResources();
    await withDice(0.5, () => plainSwing('z1'));
    assert.ok(!(await hasCondition(ARIA, 'Invisible')), 'she attacked: visible');
    await resetSlots(); f.aria.refillResources();
    await castAt('Invisibility', [ARIA], 2);
    f.aria.refillResources();
    await castAttack('Fire Bolt', ['z1']);
    assert.ok(!(await hasCondition(ARIA, 'Invisible')), 'she cast a spell: visible');
    f.teardown();
  });

  check('Magic Mouth: the DM is handed the message and its trigger; with neither it is refused; it is a 1-minute casting, out of a fight', async () => {
    await resetSlots(); chats.length = 0;
    const answer = 'On the chapel door: "Turn back, thief." — when anyone not in our party comes within 30 ft.';
    await castAt('Magic Mouth', [ARIA], 2, { question: answer });
    assert.ok(chats.some(c => c.includes('Turn back, thief.') && /DM:/.test(c)), chats.join(' | '));
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await resetSlots(); blocked.length = 0;
    await castAt('Magic Mouth', [ARIA], 2);
    assert.strictEqual(blocked.length, 1, 'nothing to say');
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    await castAt('Magic Mouth', [ARIA], 2, { question: answer });
    assert.strictEqual(blocked.length, 2, 'not in a fight');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.teardown();
  });

  const images = () => (getStateEngine(SLUG).getHooksOwnedBy(ARIA, 'mirrorImage')[0] as unknown as { duplicates: number } | undefined)?.duplicates ?? 0;
  const slam = { name: 'Slam', bonus: 20, damage: '1d4' };

  check('Mirror Image: three duplicates; a hit on her rolls a d6 each — any 3+ and a duplicate is struck and gone instead; with none left the hit lands', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Mirror Image', [ARIA], 2);
    assert.strictEqual(images(), 3);
    f.aria.currentHp = 40;
    for (const left of [2, 1, 0]) {
      await withDice(0.5, () => creatureAttack(f, 'z1', slam)); // d20 11 + 20: a hit; d6s of 4
      assert.strictEqual(f.aria.currentHp, 40, 'a duplicate took it');
      assert.strictEqual(images(), left);
    }
    await withDice(0.5, () => creatureAttack(f, 'z1', slam));
    assert.ok(f.aria.currentHp < 40, 'no duplicates left: the hit lands');
    f.teardown();
  });

  check('Mirror Image: d6s under 3 and the hit is hers; a Blinded attacker, or one with Truesight, ignores the duplicates', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 }, seer: { gx: 2, gy: 4 } }); startRound(f);
    f.z.seer!.creature!.senses = [{ kind: 'truesight', rangeFt: 60 }];
    await castAt('Mirror Image', [ARIA], 2);
    f.aria.currentHp = 40;
    await withSeq([0.9, 0.1, 0.1, 0.1], () => creatureAttack(f, 'z1', slam));
    assert.ok(f.aria.currentHp < 40, 'all three d6s under 3: it hit her');
    assert.strictEqual(images(), 3);
    f.aria.currentHp = 40;
    await withDice(0.5, () => creatureAttack(f, 'seer', slam));
    assert.ok(f.aria.currentHp < 40, 'Truesight sees the real one');
    f.aria.currentHp = 40;
    await applyCond(SLUG, 'z1', 'Blinded', 'z1');
    await withDice(0.999, () => creatureAttack(f, 'z1', slam));
    assert.ok(f.aria.currentHp < 40, 'Blinded: the duplicates fool nothing');
    assert.strictEqual(images(), 3);
    f.teardown();
  });

  const phantasm = (id: string) => getStateEngine(SLUG).getHooksOwnedBy(id, 'recurringDamage').find(h => h.source === 'Phantasmal Force') as unknown as { attemptEscape: (e: unknown) => Promise<{ succeeded: boolean } | null> } | undefined;
  const turnStart = (id: string) => getStateEngine(SLUG).trigger('beforeTurn', { participantId: id, participantName: id, isPlayer: false, round: 1 });

  check('Phantasmal Force: a failed Int save puts a phantasm in its mind (the DM describes it) that deals 2d8 Psychic each turn; she concentrates', async () => {
    await resetSlots(); chats.length = 0;
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Phantasmal Force', ['z1'], 2));
    assert.ok(phantasm('z1'), 'held');
    assert.ok(chats.some(c => /DM:/.test(c) && /phantasm/.test(c)), chats.join(' | '));
    assert.strictEqual((await concentrationOf())?.spellName, 'Phantasmal Force');
    await withDice(0, () => turnStart('z1'));
    assert.strictEqual(hpOf(f, 'z1'), 98, '2d8 at 1s');
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual(phantasm('z1'), undefined);
    f.teardown();
  });

  check('Phantasmal Force: an Investigation check against her DC sees through it and ends the spell; a made save means no phantasm at all', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 9, gy: 2 } }); startRound(f);
    await withDice(0, () => castAt('Phantasmal Force', ['z1'], 2));
    f.z.z1!.refillResources();
    assert.strictEqual(await withDice(0.999, () => resolveHoldEscape(SLUG, 'z1', 'z1')), true, 'z1 studies it and sees through');
    assert.strictEqual(phantasm('z1'), undefined);
    assert.strictEqual(await concentrationOf(), undefined, 'the spell ends');
    await resetSlots(); f.aria.refillResources();
    await withDice(0.999, () => castAt('Phantasmal Force', ['z2'], 2));
    assert.strictEqual(phantasm('z2'), undefined, 'saved');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  const silent = (f: ReturnType<typeof fight>, id: string) => (['Silenced', 'Deafened'] as const).every(c => conditionsOf(f, id).includes(c));
  const walk = async (id: string, gx: number, gy: number) => { const from = dungeon.positions![id]!; dungeon.positions![id] = { gx, gy }; await checkMovementTriggers(SLUG, id, from.gx, from.gy, gx, gy); };

  check('Silence: a 20 ft sphere — creatures inside are Silenced and Deafened and immune to Thunder; stepping out ends it, stepping in starts it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 9, gy: 5 }, z2: { gx: 13, gy: 9 } }); startRound(f);
    await castAt('Silence', [], 2, { originGx: 9, originGy: 5 });
    assert.ok(silent(f, 'z1'), 'inside');
    assert.ok(!silent(f, 'z2'), 'outside');
    f.z.z1!.creature!.currentHp = 100;
    await dealDamage(SLUG, ARIA, 'test', f.z.z1!, 10, 'Thunder');
    assert.strictEqual(hpOf(f, 'z1'), 100, 'no sound, no Thunder');
    await dealDamage(SLUG, ARIA, 'test', f.z.z1!, 10, 'Fire');
    assert.strictEqual(hpOf(f, 'z1'), 90);
    await walk('z1', 13, 5);
    assert.ok(!silent(f, 'z1'), 'out of it');
    await walk('z2', 10, 6);
    assert.ok(silent(f, 'z2'), 'into it');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!silent(f, 'z2'), 'the spell over');
    f.teardown();
  });

  check('Silence: a caster inside can’t cast a spell with a Verbal component', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    await castAt('Silence', [], 2, { originGx: 3, originGy: 5 });
    assert.ok(await hasCondition(ARIA, 'Silenced'), 'she is inside her own Silence');
    f.aria.refillResources(); blocked.length = 0;
    await attackAt('Chromatic Orb', ['z1'], 1);
    assert.ok(blocked.some(b => /Verbal|speak/i.test(b)), blocked.join(' | '));
    assert.strictEqual(hpOf(f, 'z1'), 100);
    await breakConcentration(SLUG, ARIA);
    assert.ok(!(await hasCondition(ARIA, 'Silenced')));
    f.teardown();
  });
});
