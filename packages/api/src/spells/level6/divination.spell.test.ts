import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getStateEngine } from '@/state.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { SLUG, blocked, bootFixture, castAt, chats, check, concentrationOf, fight, idOf, resetSlots, setLevel, shutdownFixture, startRound } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');

describe('Level 6 divination', () => {
  beforeAll(async () => {
    await bootFixture('level6-divination');
    await setLevel(11);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Find the Path: she names a place she knows; the DM tells the way, while she concentrates', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Find the Path', [], 6, { question: 'the Sunken Library under Varr' });
    assert.ok(chats.some(c => /the Sunken Library under Varr/.test(c) && /DM:/.test(c)), chats.join(' | '));
    assert.strictEqual((await concentrationOf())?.spellName, 'Find the Path');
    await breakConcentration(SLUG, ARIA);
  });

  check('True Seeing: the willing creature she touches sees the Invisible for an hour; a foe can\u2019t be given it', async () => {
    await resetSlots(); blocked.length = 0;
    const f = fight({ z1: { gx: 3, gy: 5 } }, true); startRound(f);
    await castAt('True Seeing', [BEX], 6);
    assert.ok(getStateEngine(SLUG).hasHookOwnedBy(BEX, 'seesInvisible'), 'Truesight');
    f.aria.refillResources(); await resetSlots();
    await castAt('True Seeing', ['z1'], 6);
    assert.ok(!getStateEngine(SLUG).hasHookOwnedBy('z1', 'seesInvisible'), 'not a foe');
    f.teardown();
  });
});
