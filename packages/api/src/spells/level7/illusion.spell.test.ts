import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { SLUG, bootFixture, castAt, chats, check, concentrationOf, idOf, resetSlots, setLevel, shutdownFixture } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 7 illusion', () => {
  beforeAll(async () => {
    await bootFixture('level7-illusion');
    await setLevel(13);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  for (const [spell, ask, re, held] of [
    ['Mirage Arcane', 'the pass looks like a sheer cliff', /sheer cliff/, false],
    ['Project Image', 'my double at the council table in Varr', /council table in Varr/, true],
    ['Simulacrum', 'a copy of the captain of the guard', /captain of the guard/, false],
  ] as const) {
    check(`${spell}: the DM is told what she makes`, async () => {
      await resetSlots(); chats.length = 0;
      await castAt(spell, [], 7, { question: ask });
      assert.ok(chats.some(c => re.test(c) && /DM:/.test(c)), chats.join(' | '));
      if (held) { assert.strictEqual((await concentrationOf())?.spellName, spell); await breakConcentration(SLUG, ARIA); }
    });
  }
});
