import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { applyLongRest } from '@/rest.ts';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { SLUG, aria, blocked, bootFixture, castAt, chats, check, concentrationOf, dungeon, fight, idOf, resetSlots, setLevel, shutdownFixture, sleep, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 4 divination', () => {
  beforeAll(async () => {
    await bootFixture('level4-divination');
    await setLevel(7);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Locate Creature: the direction and distance to the nearest creature of the kind named, while she concentrates; one not on the map goes to the DM', async () => {
    await resetSlots(); chats.length = 0; dungeon.entities = [];
    dungeon.positions = { Aria: { gx: 2, gy: 5 } };
    dungeon.entities.push({ id: 'ogre', type: 'creature', name: 'Hill Ogre', x: 12, y: 5, discovered: false, statBlock: { creatureType: 'Giant', attacks: [] } } as never);
    await castAt('Locate Creature', [ARIA], 4, { question: 'ogre' });
    assert.ok(chats.some(c => /Hill Ogre is 50 ft east/.test(c)), chats.join(' | '));
    assert.strictEqual((await concentrationOf())?.spellName, 'Locate Creature');
    await breakConcentration(SLUG, ARIA); await resetSlots(); chats.length = 0;
    await castAt('Locate Creature', [ARIA], 4, { question: 'unicorn' });
    assert.ok(chats.some(c => /unicorn.*\(DM:/.test(c)), chats.join(' | '));
    dungeon.entities = [];
    await breakConcentration(SLUG, ARIA);
  });

  check('Divination: she asks about a goal within 7 days and the DM answers truly; a second casting before a Long Rest has a 25% chance of no answer', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Divination', [], 4, { question: 'will the duke betray us at the wedding?' });
    assert.ok(chats.some(c => /will the duke betray us/.test(c) && /DM:/.test(c)), chats.join(' | '));
    await resetSlots(); chats.length = 0;
    await withDice(0.1, () => castAt('Divination', [], 4, { question: 'and the bishop?' })); // 0.1 < 25%
    assert.ok(chats.some(c => /no answer/i.test(c)), chats.join(' | '));
    await updateCharacter(SLUG, ARIA, c => ({ ...c, ...applyLongRest(c, true) }));
    await resetSlots(); chats.length = 0;
    await withDice(0.1, () => castAt('Divination', [], 4, { question: 'and the bishop?' }));
    assert.ok(chats.some(c => /DM:/.test(c)), 'after a Long Rest, an answer again');
    blocked.length = 0;
    await castAt('Divination', [], 4);
    assert.ok(blocked.length > 0, 'it needs a question');
  });

  check('Arcane Eye: an invisible eye appears within 30 ft; a Bonus Action moves it 30 ft; it ends with her concentration', async () => {
    await resetSlots(); dungeon.entities = [];
    const f = fight({ z1: { gx: 13, gy: 9 } }); startRound(f);
    await castAt('Arcane Eye', [], 4, { originGx: 6.5, originGy: 5.5 });
    const eye = () => dungeon.entities.find(e => e.name === 'Arcane Eye');
    assert.ok(eye(), 'there');
    assert.strictEqual((await concentrationOf())?.spellName, 'Arcane Eye');
    f.aria.refillResources();
    aria.emit('combat:hazard:move', { hazardId: eye()!.id, gx: 11, gy: 5 }); await sleep(800);
    assert.deepStrictEqual([eye()!.x, eye()!.y], [11, 5], 'moved');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0, 'a Bonus Action');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!eye(), 'gone');
    f.teardown();
  });
});
