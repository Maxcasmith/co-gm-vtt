import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { loadPartyAllies, savePartyAllies } from '@/storage.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { SLUG, bootFixture, castAt, chats, check, concentrationOf, conditionsOf, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, sleep, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 6 necromancy', () => {
  beforeAll(async () => {
    await bootFixture('level6-necromancy');
    await setLevel(11);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Circle of Death: a 60-ft-radius sphere on a point — each creature in it saves (Con), 8d8 Necrotic, half on a success', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 12, gy: 9 } }); startRound(f);
    await withDice(0, () => castAt('Circle of Death', ['z1', 'z2'], 6, { originGx: 10, originGy: 7 }));
    assert.deepStrictEqual([hpOf(f, 'z1'), hpOf(f, 'z2')], [92, 92]);
    f.teardown();
  });

  check('Harm: a failed Con save — 14d6 Necrotic, and the Hit Point maximum drops by as much; a made save is half the damage only', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 7 } }); startRound(f);
    await withDice(0, () => castAt('Harm', ['z1'], 6)); // 14d6 at 1s
    assert.strictEqual(hpOf(f, 'z1'), 86);
    assert.strictEqual(f.z.z1!.creature!.hp, 86, 'its maximum is 86 now');
    f.aria.refillResources(); await resetSlots();
    await withDice(0.999, () => castAt('Harm', ['z2'], 6)); // 14d6 at 6s, halved
    assert.strictEqual(hpOf(f, 'z2'), 58);
    assert.strictEqual(f.z.z2!.creature!.hp, 100, 'saved: its maximum stays');
    f.teardown();
  });

  check('Eyebite (Asleep): a failed Wis save and it falls Unconscious; damage wakes it; a Magic action on a later turn aims at another, with no slot', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 7 } }); startRound(f);
    await withDice(0, () => castAt('Eyebite', ['z1'], 6, { chosenMode: 'Asleep' }));
    assert.ok(conditionsOf(f, 'z1').includes('Unconscious'));
    assert.strictEqual((await concentrationOf())?.spellName, 'Eyebite');
    await dealDamage(SLUG, ARIA, 'Fire Bolt', f.z.z1!, 1, 'Fire'); await sleep(300);
    assert.ok(!conditionsOf(f, 'z1').includes('Unconscious'), 'woken by the hurt');
    f.aria.refillResources();
    await withDice(0, () => castAt('Eyebite', ['z2'], 6, { chosenMode: 'Sickened' }));
    assert.ok(conditionsOf(f, 'z2').includes('Poisoned'), 'another target, Sickened');
    assert.strictEqual((await (await import('@/storage.ts')).getCharacter(SLUG, ARIA))?.spellSlotsUsed?.[5], 1, 'one slot');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!conditionsOf(f, 'z2').includes('Poisoned'), 'ends with her concentration');
    f.teardown();
  });

  check('Eyebite (Panicked): a failed Wis save and it is Frightened', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Eyebite', ['z1'], 6, { chosenMode: 'Panicked' }));
    assert.ok(conditionsOf(f, 'z1').includes('Frightened'));
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Create Undead: three Ghouls rise to serve her (four from a 7th-level slot)', async () => {
    await savePartyAllies(SLUG, []); await resetSlots();
    await castAt('Create Undead', [ARIA], 6);
    const ghouls = (await loadPartyAllies(SLUG)).filter(a => a.summonedBy === 'Create Undead');
    assert.strictEqual(ghouls.length, 3);
    assert.deepStrictEqual([ghouls[0]!.creatureType, ghouls[0]!.ownerId, ghouls[0]!.ac, ghouls[0]!.multiattack], ['Undead', ARIA, 12, 2], 'the SRD Ghoul: AC 12, two Bites');
    await savePartyAllies(SLUG, []);
  });

  check('Magic Jar: the DM is told the vessel and that her body lies catatonic while her soul is in it', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Magic Jar', [], 6, { question: 'my silver reliquary' });
    assert.ok(chats.some(c => /my silver reliquary/.test(c) && /DM:/.test(c)), chats.join(' | '));
  });
});
