import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { bootFixture, castAt, chats, check, resetSlots, setLevel, shutdownFixture } from '@/spells/fixture.ts';

describe('Level 6 illusion', () => {
  beforeAll(async () => {
    await bootFixture('level6-illusion');
    await setLevel(11);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Programmed Illusion: the DM is told the image, its script and its trigger, and the Investigation DC to see through it', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Programmed Illusion', [], 6, { question: 'a stone guardian warns off whoever touches the vault door' });
    assert.ok(chats.some(c => /stone guardian warns off/.test(c) && /DM:/.test(c) && /DC \d+/.test(c)), chats.join(' | '));
  });
});
