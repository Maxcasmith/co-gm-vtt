// Warlock level 2 — Magical Cunning (exploration: a 1-minute rite for half the Pact slots back) and the level 2
// Invocation picks, on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/classes/warlock2.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { applyResourceRestRegain, levelUpSections, ALL_SOURCES } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getWorldTimeSecs } from '@/combat/runtime/environment.ts';
import { ALL_SPELLS } from '@/routes/spells.ts';
import { SLUG, aria, bootFixture, check, fight, idOf, shutdownFixture, sleep } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const blocked: string[] = [];
const asWarlock = (level: number, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Warlock', level, classes: [{ class: 'Warlock', level }], proficiencyBonus: 2, resourceUses: {}, spellSlotsUsed: [], pactSlotsUsed: 0, invocations: ['Pact of the Blade'], ...extra,
} as Character));
const char = async () => (await getCharacter(SLUG, ARIA))!;
const rite = async () => { aria.emit('character:magicalCunning', { characterId: ARIA }); await sleep(700); };

describe('Warlock 2', () => {
  beforeAll(async () => {
    await bootFixture('warlock2');
    aria.on('combat:attack:blocked', ({ reason }: { reason: string }) => blocked.push(reason));
  });
  afterAll(shutdownFixture);

  check('Magical Cunning: half the Pact slots back (round up), a minute on the clock, once per Long Rest', async () => {
    await asWarlock(2, { pactSlotsUsed: 2 });
    const before = await getWorldTimeSecs(SLUG);
    await rite();
    let c = await char();
    assert.strictEqual(c.pactSlotsUsed, 1, `2 slots: 1 back — ${blocked.at(-1)}`);
    assert.strictEqual(await getWorldTimeSecs(SLUG) - before, 60);
    blocked.length = 0;
    await rite();
    assert.match(blocked.at(-1) ?? '', /spent until your next Long Rest/);
    assert.strictEqual((await char()).pactSlotsUsed, 1);
    c = await char();
    assert.strictEqual(applyResourceRestRegain(c, 'long').magicalCunning, 1);
    assert.strictEqual(applyResourceRestRegain(c, 'short').magicalCunning, 0, 'not on a Short Rest');
  });

  check('Magical Cunning: three slots (Warlock 11) give two back; never more than were spent', async () => {
    await asWarlock(11, { pactSlotsUsed: 3 });
    await rite();
    assert.strictEqual((await char()).pactSlotsUsed, 1);
    await asWarlock(11, { pactSlotsUsed: 1 });
    await rite();
    assert.strictEqual((await char()).pactSlotsUsed, 0);
  });

  check('Magical Cunning: refused with no slot spent (the use is kept), in a fight, and at Warlock 1', async () => {
    await asWarlock(2);
    blocked.length = 0;
    await rite();
    assert.match(blocked.at(-1) ?? '', /No Pact Magic slots to regain/);
    assert.strictEqual((await char()).resourceUses?.['magicalCunning'], undefined, 'kept');
    await asWarlock(2, { pactSlotsUsed: 2 });
    const f = fight({ z1: { gx: 6, gy: 5 } });
    await rite();
    assert.match(blocked.at(-1) ?? '', /not in a fight/);
    f.teardown();
    await asWarlock(1, { pactSlotsUsed: 1 });
    await rite();
    assert.match(blocked.at(-1) ?? '', /don't have Magical Cunning/);
    assert.strictEqual((await char()).pactSlotsUsed, 1);
  });

  check('Eldritch Invocations: Warlock 1 → 2 picks two more (three in all)', async () => {
    await asWarlock(1);
    const c = await char();
    const s = levelUpSections({ character: c, classes: c.classes!, className: 'Warlock', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES }, {}).find(x => /invocation/i.test(x.id) || /Invocation/.test(x.title));
    assert.ok(s, 'an Invocation pick');
    assert.strictEqual(s.count, 2);
    assert.ok(!s.options.some(o => o.name === 'Pact of the Blade'), 'not one already known');
  });
});
