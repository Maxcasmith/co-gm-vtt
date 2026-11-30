import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { dealDamage } from '@/combat/ai/executor.ts';
import { SLUG, blocked, bootFixture, castAt, chats, check, concentrationOf, conditionsOf, endTurn, fight, idOf, resetSlots, setLevel, shutdownFixture, sleep, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const slot = async (level: number) => (await getCharacter(SLUG, ARIA))?.spellSlotsUsed?.[level - 1] ?? 0;

describe('Level 5 enchantment', () => {
  beforeAll(async () => {
    await bootFixture('level5-enchantment');
    await setLevel(9);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Dominate Person: a Humanoid failing its Wis save is Charmed while she concentrates; each time it is hurt it saves again, a success ending it; a Beast can’t be targeted', async () => {
    await resetSlots(); blocked.length = 0;
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 7 } }, false, {}, { types: { z1: 'Humanoid', z2: 'Beast' } }); startRound(f);
    await castAt('Dominate Person', ['z2'], 5);
    assert.ok(!conditionsOf(f, 'z2').includes('Charmed'), 'not a Beast: ' + blocked.join(' | '));
    await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Dominate Person', ['z1'], 5));
    assert.ok(conditionsOf(f, 'z1').includes('Charmed'));
    assert.strictEqual((await concentrationOf())?.spellName, 'Dominate Person');
    await withDice(0, async () => { await dealDamage(SLUG, ARIA, 'Fire Bolt', f.z.z1!, 3, 'Fire'); await sleep(300); }); // the re-save runs after the damage
    assert.ok(conditionsOf(f, 'z1').includes('Charmed'), 'hurt, failed again');
    await withDice(0.999, async () => { await dealDamage(SLUG, ARIA, 'Fire Bolt', f.z.z1!, 3, 'Fire'); await sleep(300); });
    assert.ok(!conditionsOf(f, 'z1').includes('Charmed'), 'hurt, saved: free');
    assert.ok(!(await concentrationOf()), 'the spell is over');
    f.teardown();
  });

  check('Hold Monster: any creature failing its Wis save is Paralyzed; at the end of each of its turns it saves again, a success ending it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }, false, {}, { types: { z1: 'Monstrosity' } }); startRound(f);
    await withDice(0, () => castAt('Hold Monster', ['z1'], 5));
    assert.ok(conditionsOf(f, 'z1').includes('Paralyzed'), 'not only Humanoids');
    await withDice(0, () => endTurn('z1', 2));
    assert.ok(conditionsOf(f, 'z1').includes('Paralyzed'), 'failed: still held');
    await withDice(0.999, () => endTurn('z1', 3));
    assert.ok(!conditionsOf(f, 'z1').includes('Paralyzed'), 'saved: free');
    await breakConcentration(SLUG, ARIA);
    f.teardown();
  });

  check('Hold Monster: one more creature per slot level above 5th', async () => {
    await resetSlots(); await setLevel(11);
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 7 }, z3: { gx: 7, gy: 6 } }); startRound(f);
    await withDice(0, () => castAt('Hold Monster', ['z1', 'z2', 'z3'], 6));
    assert.deepStrictEqual(['z1', 'z2', 'z3'].map(id => conditionsOf(f, id).includes('Paralyzed')), [true, true, false], 'two from a 6th-level slot');
    assert.strictEqual(await slot(6), 1);
    await breakConcentration(SLUG, ARIA); await setLevel(9);
    f.teardown();
  });

  check('Modify Memory: a failed Wis save — Charmed and Incapacitated while she concentrates, and the DM is told the memory she reshapes; any damage ends it', async () => {
    await resetSlots(); chats.length = 0;
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Modify Memory', ['z1'], 5, { question: 'forget seeing us at the gate' }));
    assert.ok(conditionsOf(f, 'z1').includes('Charmed') && conditionsOf(f, 'z1').includes('Incapacitated'));
    assert.ok(chats.some(c => /forget seeing us at the gate/.test(c) && /DM:/.test(c)), chats.join(' | '));
    await withDice(0.5, () => dealDamage(SLUG, ARIA, 'Fire Bolt', f.z.z1!, 1, 'Fire'));
    assert.ok(!conditionsOf(f, 'z1').includes('Charmed') && !conditionsOf(f, 'z1').includes('Incapacitated'), 'hurt: it ends');
    assert.ok(!getStateEngine(SLUG).hasHookFromSource('z1', 'Modify Memory'));
    f.teardown();
  });

  check('Geas: a minute’s casting, so not in a fight; out of one the DM is told the command, the Wis save at her DC, and the 5d10 for defying it', async () => {
    await resetSlots(); blocked.length = 0;
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await castAt('Geas', ['z1'], 5, { question: 'the smuggler: bring us the ledger by dawn' });
    assert.strictEqual(await slot(5), 0, 'refused in a fight');
    f.teardown();
    await resetSlots(); chats.length = 0;
    await castAt('Geas', [], 5, { question: 'the smuggler: bring us the ledger by dawn' });
    assert.ok(chats.some(c => /bring us the ledger/.test(c) && /DM:/.test(c) && /DC \d+/.test(c) && /5d10/.test(c)), chats.join(' | '));
  });
});
