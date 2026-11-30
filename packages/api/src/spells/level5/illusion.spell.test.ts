import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { SLUG, attackAt, bootFixture, castAt, chats, check, concentrationOf, dungeon, fight, hasCondition, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');

describe('Level 5 illusion', () => {
  beforeAll(async () => {
    await bootFixture('level5-illusion');
    await setLevel(9);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Creation: a minute’s casting — the DM is told the object of shadow-stuff and how long its material lasts', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Creation', [], 5, { question: 'a stout wooden ladder' });
    assert.ok(chats.some(c => /a stout wooden ladder/.test(c) && /DM:/.test(c) && /24 hours/.test(c)), chats.join(' | '));
  });

  check('Dream: the DM is told whose dreams the messenger enters and the Wis save at her DC if it is terrifying', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Dream', [], 5, { question: 'the warlord, a terrifying warning' });
    assert.ok(chats.some(c => /the warlord, a terrifying warning/.test(c) && /DM:/.test(c) && /DC \d+/.test(c)), chats.join(' | '));
  });

  check('Mislead: she turns Invisible and an illusory double appears where she stands; attacking ends the invisibility, not the double; both end with her concentration', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 6, gy: 5 } }); startRound(f);
    await castAt('Mislead', [ARIA], 5);
    assert.strictEqual((await concentrationOf())?.spellName, 'Mislead');
    assert.ok(await hasCondition(ARIA, 'Invisible'), 'Invisible');
    const double = () => dungeon.entities.find(e => e.illusion && e.name === 'Mislead');
    assert.deepStrictEqual([double()?.x, double()?.y], [2, 5], 'the double on her cell');
    assert.ok(double()?.illusion?.moveRangeFt, 'it can be moved');
    f.aria.refillResources();
    await withDice(0.5, () => attackAt('Fire Bolt', ['z1'], 0));
    assert.ok(!(await hasCondition(ARIA, 'Invisible')), 'seen once she attacks');
    assert.ok(double(), 'the double stays');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!double(), 'gone with her concentration');
    f.teardown();
  });

  check('Seeming: each creature she picks takes the look she gives it — allies willingly, a foe only on a failed Cha save', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 7 } }, true); startRound(f);
    await withDice(0.999, () => castAt('Seeming', [ARIA, BEX, 'z1'], 5, { question: 'travelling monks' }));
    const engine = getStateEngine(SLUG);
    assert.deepStrictEqual([ARIA, BEX, 'z1'].map(id => engine.hasHookFromSource(id, 'Seeming')), [true, true, false], 'z1 saved');
    f.aria.refillResources(); await resetSlots();
    await withDice(0, () => castAt('Seeming', ['z2'], 5, { question: 'a merchant' }));
    assert.ok(engine.hasHookFromSource('z2', 'Seeming'), 'z2 failed');
    f.teardown();
  });
});
