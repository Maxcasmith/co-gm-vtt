import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { characterLanguages, LANGUAGES } from 'shared';
import { getCharacter } from '@/storage.ts';
import { advanceClock } from '@/effects.ts';
import { speechFor } from '@/speech.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { SLUG, blocked, bootFixture, castAt, chats, check, concentrationOf, fight, idOf, resetSlots, setLevel, shutdownFixture, slotsUsed, startRound } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const sheet = async () => (await getCharacter(SLUG, ARIA))!;

describe('Level 3 divination', () => {
  beforeAll(async () => {
    await bootFixture('level3-divination');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Clairvoyance: she names the place; the DM is told she sees (or hears) there through an invisible sensor while she concentrates — out of a fight only (10 minutes to cast)', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Clairvoyance', [], 3, { question: 'the chapel behind the north door', chosenMode: 'Seeing' });
    const line = chats.find(c => c.includes('Clairvoyance')) ?? '';
    assert.match(line, /the chapel behind the north door/, line);
    assert.match(line, /seeing/i);
    assert.match(line, /DM:/);
    assert.strictEqual((await concentrationOf())?.spellName, 'Clairvoyance');
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await breakConcentration(SLUG, ARIA);
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f); blocked.length = 0;
    await castAt('Clairvoyance', [], 3, { question: 'the chapel', chosenMode: 'Seeing' });
    assert.ok(blocked.length > 0, 'not in a fight');
    f.teardown();
  });

  check('Sending: a message of 25 words or fewer reaches the creature she names, who may answer — the DM plays the reply; a longer one is refused, nothing spent', async () => {
    await resetSlots(); chats.length = 0; blocked.length = 0;
    await castAt('Sending', [], 3, { question: 'Brother Ansel: we are pinned at the old mill, send riders before dusk.' });
    const line = chats.find(c => c.includes('Sending')) ?? '';
    assert.match(line, /pinned at the old mill/, line);
    assert.match(line, /25 words/);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 1]);
    await resetSlots();
    await castAt('Sending', [], 3, { question: Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ') });
    assert.match(blocked.at(-1) ?? '', /25 words/);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
  });

  check('Tongues: the creature she touches understands every spoken language for an hour — an Elvish line reads plainly — then it wears off', async () => {
    await resetSlots();
    const line = 'The elf says, "The bridge is out."';
    assert.notStrictEqual(speechFor(line, ['Elvish'], await sheet()).text, line, 'scrambled before');
    await castAt('Tongues', [ARIA], 3);
    assert.deepStrictEqual([...characterLanguages(await sheet())].sort(), [...LANGUAGES].sort(), 'every language');
    assert.strictEqual(speechFor(line, ['Elvish'], await sheet()).text, line);
    await advanceClock(SLUG, 3600 + 1);
    assert.notStrictEqual(speechFor(line, ['Elvish'], await sheet()).text, line, 'gone after an hour');
  });
});
