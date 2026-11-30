import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { bootFixture, castAt, chats, check, resetSlots, setLevel, shutdownFixture } from '@/spells/fixture.ts';

describe('Level 8 necromancy', () => {
  beforeAll(async () => {
    await bootFixture('level8-necromancy');
    await setLevel(15);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Clone: an hour’s casting — the DM is told whose clone grows in the vessel', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Clone', [], 8, { question: 'a clone of myself, my age now' });
    assert.ok(chats.some(c => /a clone of myself/.test(c) && /DM:/.test(c)), chats.join(' | '));
  });
});
