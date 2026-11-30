import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter } from '@/storage.ts';
import { trySpendSpellCast } from '@/combat/runtime/resources.ts';
import { rollSkillCheck } from '@/combat/runtime/rolls.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { SLUG, bootFixture, castAt, chats, check, conditionsOf, endTurn, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, sleep, speedOf, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');

describe('Level 8 enchantment', () => {
  beforeAll(async () => {
    await bootFixture('level8-enchantment');
    await setLevel(15);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Antipathy/Sympathy: an hour’s casting — the DM is told the target, the kind of creature and which it is', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Antipathy/Sympathy', [], 8, { question: 'antipathy on the crypt door, against undead' });
    assert.ok(chats.some(c => /antipathy on the crypt door/.test(c) && /DM:/.test(c) && /DC \d+/.test(c)), chats.join(' | '));
  });

  check('Befuddlement: a failed Int save — 10d12 Psychic and no more spellcasting', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }, true); startRound(f);
    await withDice(0, () => castAt('Befuddlement', ['z1'], 8)); // 10d12 at 1s
    assert.strictEqual(hpOf(f, 'z1'), 90);
    f.aria.refillResources(); await resetSlots();
    await withDice(0, () => castAt('Befuddlement', [BEX], 8));
    const bex = (await getCharacter(SLUG, BEX))!;
    assert.match(await trySpendSpellCast(SLUG, BEX, bex, 1, 'Magic Missile') ?? '', /can't cast spells/);
    f.bex!.currentHp = 40;
    f.teardown();
  });

  check('Dominate Monster: any creature failing its Wis save is Charmed; hurt, it saves again', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }, false, {}, { types: { z1: 'Dragon' } }); startRound(f);
    await withDice(0, () => castAt('Dominate Monster', ['z1'], 8));
    assert.ok(conditionsOf(f, 'z1').includes('Charmed'), 'not only Humanoids');
    await withDice(0.999, async () => { await dealDamage(SLUG, ARIA, 'Fire Bolt', f.z.z1!, 3, 'Fire'); await sleep(300); });
    assert.ok(!conditionsOf(f, 'z1').includes('Charmed'), 'hurt, saved: free');
    f.teardown();
  });

  check('Glibness: for an hour a Charisma check’s d20 never counts as less than 15', async () => {
    await resetSlots();
    await castAt('Glibness', [ARIA], 8);
    const r = await withDice(0, () => rollSkillCheck(SLUG, ARIA, 'Persuasion', 30));
    assert.ok(r.breakdown!.total >= 15, `a 1 counts as 15 (${r.breakdown!.total})`);
  });

  check('Power Word Stun: a creature of 150 HP or fewer is Stunned, saving (Con) at the end of each of its turns; one with more only loses its Speed', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 7 } }); startRound(f);
    f.z.z2!.creature!.currentHp = 200; f.z.z2!.creature!.hp = 200;
    await castAt('Power Word Stun', ['z1'], 8);
    assert.ok(conditionsOf(f, 'z1').includes('Stunned'));
    await withDice(0.999, () => endTurn('z1', 2));
    assert.ok(!conditionsOf(f, 'z1').includes('Stunned'), 'shaken off');
    f.aria.refillResources(); await resetSlots();
    await castAt('Power Word Stun', ['z2'], 8);
    assert.ok(!conditionsOf(f, 'z2').includes('Stunned'), '200 HP: not stunned');
    assert.strictEqual(await speedOf('z2'), 0, 'but its Speed is 0');
    f.teardown();
  });
});
