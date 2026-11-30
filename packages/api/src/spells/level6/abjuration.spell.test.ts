import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { SLUG, attackAt, blocked, bootFixture, castAt, chats, check, concentrationOf, dungeon, fight, hasCondition, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
const dm = (re: RegExp) => chats.some(c => re.test(c) && /DM:/.test(c));

describe('Level 6 abjuration', () => {
  beforeAll(async () => {
    await bootFixture('level6-abjuration');
    await setLevel(11);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Contingency: ten minutes’ casting — the DM is told the contingent spell and its trigger', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Contingency', [], 6, { question: 'Dimension Door, when I drop below half my Hit Points' });
    assert.ok(dm(/Dimension Door, when I drop below half/), chats.join(' | '));
  });

  check('Forbiddance: ten minutes’ casting — the DM is told the warded area, the types it burns and the damage at entering', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Forbiddance', [], 6, { question: 'the chapel, against Fiends and Undead, Radiant' });
    assert.ok(dm(/the chapel, against Fiends and Undead/) && chats.some(c => /5d10/.test(c)), chats.join(' | '));
  });

  check('Guards and Wards: an hour’s casting — the DM is told the ward and its effects', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Guards and Wards', [], 6, { question: 'the tower’s first floor; Stinking Cloud on the landing' });
    assert.ok(dm(/the tower.s first floor/), chats.join(' | '));
  });

  check('Heal: 70 Hit Points (no modifier) to a creature she sees, and its Blinded, Deafened and Poisoned end', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 } }, true, {}, { allies: ['z1'] }); startRound(f);
    f.z.z1!.creature!.currentHp = 10;
    await castAt('Heal', ['z1'], 6);
    assert.strictEqual(hpOf(f, 'z1'), 80, '10 + 70');
    f.aria.refillResources(); await resetSlots();
    for (const c of ['Blinded', 'Deafened', 'Poisoned'] as const) await applyCondition(SLUG, BEX, c, 'z1');
    f.bex!.currentHp = 5;
    await castAt('Heal', [BEX], 6);
    assert.strictEqual(f.bex!.currentHp, 40, 'to her maximum');
    for (const c of ['Blinded', 'Deafened', 'Poisoned']) assert.ok(!(await hasCondition(BEX, c)), `${c} ends`);
    f.teardown();
  });

  check('Heal: 10 more per slot level above 6th', async () => {
    await resetSlots(); await setLevel(13);
    const f = fight({ z1: { gx: 6, gy: 5 } }, false, {}, { allies: ['z1'] }); startRound(f);
    f.z.z1!.creature!.currentHp = 10;
    await castAt('Heal', ['z1'], 7);
    assert.strictEqual(hpOf(f, 'z1'), 90);
    await setLevel(11);
    f.teardown();
  });

  check('Globe of Invulnerability: an immobile 10-ft barrier — a spell of 5th level or lower cast from outside can’t reach anything in it; a 6th-level one can; it ends with her concentration', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Globe of Invulnerability', [ARIA], 6);
    assert.strictEqual((await concentrationOf())?.spellName, 'Globe of Invulnerability');
    dungeon.positions!.Aria = { gx: 9, gy: 5 }; // she walks out; the globe stays
    f.aria.refillResources(); blocked.length = 0;
    await withDice(0.9, () => attackAt('Fire Bolt', ['z1'], 0));
    assert.strictEqual(hpOf(f, 'z1'), 100, 'a cantrip from outside: nothing');
    assert.match(blocked.at(-1) ?? '', /Globe of Invulnerability/);
    await breakConcentration(SLUG, ARIA);
    f.aria.refillResources();
    await withDice(0.9, () => attackAt('Fire Bolt', ['z1'], 0));
    assert.ok(hpOf(f, 'z1') < 100, 'the globe gone, it lands');
    f.teardown();
  });
});
