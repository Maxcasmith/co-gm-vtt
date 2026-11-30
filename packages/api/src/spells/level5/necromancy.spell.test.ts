import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { AFTER_REST } from '@/restHooks.ts';
import { exhaustionLine } from '@/combat/dice.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { SLUG, blocked, bootFixture, castAt, chats, check, conditionsOf, endTurn, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const BEX = idOf('Bex');

describe('Level 5 necromancy', () => {
  beforeAll(async () => {
    await bootFixture('level5-necromancy');
    await setLevel(9);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  const dexMode = async (id: string) => (await withDice(0.5, () => rollSavingThrow(SLUG, id, 'dex', 10))).breakdown?.mode;

  check('Contagion: a failed Con save — 11d8 Necrotic, Poisoned, Disadvantage on saves of the ability she picked; three successes at its turn ends end it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Contagion', ['z1'], 5, { chosenAbility: 'dex' })); // 11d8 at 1s
    assert.strictEqual(hpOf(f, 'z1'), 89);
    assert.ok(conditionsOf(f, 'z1').includes('Poisoned'));
    assert.strictEqual(await dexMode('z1'), 'disadvantage', 'Dex saves at Disadvantage');
    for (const r of [2, 3]) await withDice(0.999, () => endTurn('z1', r));
    assert.ok(conditionsOf(f, 'z1').includes('Poisoned'), 'two successes: still sick');
    await withDice(0.999, () => endTurn('z1', 4));
    assert.ok(!conditionsOf(f, 'z1').includes('Poisoned'), 'the third success ends it');
    assert.ok(!getStateEngine(SLUG).hasHookFromSource('z1', 'Contagion'));
    f.teardown();
  });

  check('Contagion: three failed saves and it sets in for 7 days — no more saves end it', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await withDice(0, () => castAt('Contagion', ['z1'], 5, { chosenAbility: 'dex' }));
    for (const r of [2, 3, 4]) await withDice(0, () => endTurn('z1', r));
    for (const r of [5, 6, 7]) await withDice(0.999, () => endTurn('z1', r));
    assert.ok(conditionsOf(f, 'z1').includes('Poisoned'), 'it lasts');
    f.teardown();
  });

  const kill = async (agoSecs: number) => {
    const now = await getWorldTimeSecs(SLUG);
    await updateCharacter(SLUG, BEX, c => ({ ...c, currentHp: 0, deathState: 'dead', death: { ...c.death, killedBy: 'a troll', diedAtSecs: now - agoSecs } }));
  };

  check('Raise Dead: out of a fight, a creature dead no more than 10 days comes back at 1 HP with -4 to its D20 Tests, easing by 1 each Long Rest; dead longer, it is refused', async () => {
    await resetSlots(); blocked.length = 0;
    const ARIA = idOf('Aria'); // her 500 GP diamond, consumed (kept out of the fixture: it would stand in for Revivify's 300 GP one)
    await updateCharacter(SLUG, ARIA, c => ({ ...c, inventory: [...(c.inventory ?? []).filter(i => i.id !== 'diamond-500'), { id: 'diamond-500', name: 'Diamond', quantity: 1, cost: 500, weight: 0 } as never] }));
    await kill(11 * 86400);
    await castAt('Raise Dead', [BEX], 5);
    assert.strictEqual((await getCharacter(SLUG, BEX))?.deathState, 'dead', 'eleven days: too long');
    assert.match(blocked.at(-1) ?? '', /10 days/);
    await resetSlots();
    await kill(3 * 86400);
    await castAt('Raise Dead', [BEX], 5);
    const back = (await getCharacter(SLUG, BEX))!;
    assert.ok(!(await getCharacter(SLUG, ARIA))!.inventory!.some(i => i.id === 'diamond-500' && i.quantity > 0), 'the diamond is consumed');
    assert.deepStrictEqual([back.deathState, back.currentHp], [undefined, 1], 'alive at 1 HP');
    assert.deepStrictEqual(exhaustionLine(back).map(l => l.value), [-4], '-4 on D20 Tests');
    for (const h of AFTER_REST) await h({ campaignId: SLUG, char: back, restType: 'long', party: [back], outcome: {} } as never);
    assert.deepStrictEqual(exhaustionLine((await getCharacter(SLUG, BEX))!).map(l => l.value), [-3], 'a Long Rest eases it');
    await updateCharacter(SLUG, BEX, c => ({ ...c, currentHp: 40, revivalPenalty: 0 }));
  });

  check('Reincarnate: a Humanoid dead no more than 10 days comes back in a new body — the DM is told the species the d10 gives', async () => {
    await resetSlots(); chats.length = 0;
    await kill(86400);
    await withDice(0.25, () => castAt('Reincarnate', [BEX], 5)); // d10 = 3: Dwarf
    assert.strictEqual((await getCharacter(SLUG, BEX))?.deathState, undefined, 'alive');
    assert.ok(chats.some(c => /Dwarf/.test(c) && /DM:/.test(c)), chats.join(' | '));
    await updateCharacter(SLUG, BEX, c => ({ ...c, currentHp: 40, revivalPenalty: 0 }));
  });
});
