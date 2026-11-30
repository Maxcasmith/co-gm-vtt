import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { bootFixture, castAt, chats, check, resetSlots, setLevel, shutdownFixture } from '@/spells/fixture.ts';

describe('Level 7 abjuration', () => {
  beforeAll(async () => {
    await bootFixture('level7-abjuration');
    await setLevel(13);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Symbol: a minute\u2019s casting — the DM is told the glyph, its trigger and effect, and the DCs to notice and resist it', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Symbol', [], 7, { question: 'Stunning, on the vault floor, for anyone without the password' });
    assert.ok(chats.some(c => /Stunning, on the vault floor/.test(c) && /DM:/.test(c) && /DC \d+/.test(c)), chats.join(' | '));
  });
});
