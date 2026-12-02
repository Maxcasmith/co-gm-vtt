// Class features used out of a fight from the sheet's Skills tab (character:ability:use, AbilityDef.outOfCombat), on the
// spell fixture's real server. Aria is the user; Bex is the party member an ally feature goes to.
//   LLM_STUB=1 npx vitest run src/combat/classes/featureOutOfCombat.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { SLUG, aria, bootFixture, check, fight, hasHookOf, idOf, shutdownFixture, sleep, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
const blocked: string[] = [];
const as = (className: string, level: number, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: className, level, classes: [{ class: className, level }], resourceUses: {}, conditions: [], spellSlotsUsed: [],
  tempHp: 0, currentHp: 10, maxHp: 40, deathSaves: undefined, ...extra,
}) as Character);
const char = async (id = ARIA) => (await getCharacter(SLUG, id))!;
const use = async (abilityKey: string, extra: Record<string, unknown> = {}) => {
  aria.emit('character:ability:use', { characterId: ARIA, abilityKey, ...extra });
  await sleep(700);
};

describe('Features out of a fight', () => {
  beforeAll(async () => {
    await bootFixture('feature-ooc');
    aria.on('combat:attack:blocked', ({ reason }: { reason: string }) => blocked.push(reason));
  });
  afterAll(shutdownFixture);

  check('Second Wind: 1d10 + Fighter level back on the sheet, one use spent', async () => {
    await as('Fighter', 3);
    await withDice(0.999, () => use('secondWind')); // d10 at its max
    const c = await char();
    assert.strictEqual(c.currentHp, 10 + 10 + 3, blocked.at(-1));
    assert.strictEqual(c.resourceUses?.['secondWind'], 1, 'two uses at Fighter 3, one spent');
  });

  check('Second Wind: refused at full Hit Points, and in a fight — nothing spent', async () => {
    await as('Fighter', 3, { currentHp: 40 });
    await use('secondWind');
    assert.match(blocked.at(-1) ?? '', /full Hit Points/);
    await as('Fighter', 3);
    const f = fight({ z1: { gx: 10, gy: 5 } });
    await use('secondWind');
    assert.match(blocked.at(-1) ?? '', /combat dock/);
    assert.strictEqual((await char()).resourceUses?.['secondWind'], undefined, 'nothing spent');
    f.teardown();
  });

  check('Second Wind: refused with no uses left', async () => {
    await as('Fighter', 3, { resourceUses: { secondWind: 0 } });
    await use('secondWind');
    assert.match(blocked.at(-1) ?? '', /No uses/);
    assert.strictEqual((await char()).currentHp, 10);
  });

  check('Lay on Hands: the chosen amount onto Bex out of the pool; cure takes 5 and lifts Poisoned', async () => {
    await as('Paladin', 2); // pool 10
    await updateCharacter(SLUG, BEX, c => ({ ...c, currentHp: 20, maxHp: 40, conditions: [{ name: 'Poisoned' }] }) as Character);
    await use('layOnHands', { targetId: BEX, chosenAmount: 4 });
    assert.strictEqual((await char(BEX)).currentHp, 24, blocked.at(-1));
    assert.strictEqual((await char()).resourceUses?.['layOnHands'], 6);
    await use('layOnHands', { targetId: BEX, cureCondition: 'Poisoned' });
    assert.ok(!(await char(BEX)).conditions?.some(c => c.name === 'Poisoned'), blocked.at(-1));
    assert.strictEqual((await char()).resourceUses?.['layOnHands'], 1);
  });

  check('Bardic Inspiration: its die waits on Bex, not on the Bard; never on the Bard herself', async () => {
    await as('Bard', 1);
    await use('bardicInspiration', { targetId: ARIA });
    assert.match(blocked.at(-1) ?? '', /someone else/);
    await use('bardicInspiration', { targetId: BEX });
    assert.ok(hasHookOf(BEX, 'rollModifier'), blocked.at(-1));
    assert.ok((await char()).resourceUses?.['bardicInspiration'] !== undefined, 'a use spent');
  });

  check('Font of Magic: a level 1 slot into Sorcery Points', async () => {
    await as('Sorcerer', 2, { resourceUses: { sorceryPoints: 0 } });
    await use('fontSlotToPoints', { chosenItem: 'Level 1' });
    const c = await char();
    assert.strictEqual(c.resourceUses?.['sorceryPoints'], 1, blocked.at(-1));
    assert.strictEqual(c.spellSlotsUsed?.[0], 1);
  });

  check('A combat-only feature is refused out of a fight', async () => {
    await as('Fighter', 2);
    await use('actionSurge');
    assert.match(blocked.at(-1) ?? '', /only be used in a fight/);
  });
});
