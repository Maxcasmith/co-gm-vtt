import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter } from '@/storage.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { triggerHazardsAtTurnEnd } from '@/combat/runtime/hazards.ts';
import { isVanished } from '@/combat/runtime/vanish.ts';
import { SLUG, bootFixture, castAt, chats, check, concentrationOf, dungeon, fight, hpOf, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const dm = (re: RegExp) => chats.some(c => re.test(c) && /DM:/.test(c));

describe('Level 7 conjuration', () => {
  beforeAll(async () => {
    await bootFixture('level7-conjuration');
    await setLevel(13);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Conjure Celestial: a pillar of light on a point — a foe in it saves (Dex), 6d12 Radiant, half on a success; an ally in it is healed 4d12 + her modifier; ending a turn there is the light again', async () => {
    await resetSlots(); dungeon.entities = []; dungeon.hazardCells = [];
    const f = fight({ z1: { gx: 9, gy: 5 }, z2: { gx: 9, gy: 6 } }, false, {}, { allies: ['z2'] }); startRound(f);
    f.z.z2!.creature!.currentHp = 50;
    await withDice(0, () => castAt('Conjure Celestial', [], 7, { originGx: 8, originGy: 5 })); // 6d12 at 1s; heal 4d12 at 1s
    const mod = Math.floor(((await getCharacter(SLUG, ARIA))!.stats.int - 10) / 2);
    assert.strictEqual(hpOf(f, 'z1'), 94, 'the foe seared');
    assert.strictEqual(hpOf(f, 'z2'), 50 + 4 + mod, 'the ally healed');
    assert.strictEqual((await concentrationOf())?.spellName, 'Conjure Celestial');
    f.z.z1!.refillResources();
    await withDice(0, () => triggerHazardsAtTurnEnd(SLUG, f.z.z1!));
    assert.strictEqual(hpOf(f, 'z1'), 88, 'ending its turn there');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!dungeon.entities.some(e => e.name === 'Conjure Celestial'));
    f.teardown();
  });

  check('Etherealness: in a fight she steps into the Border Ethereal — off the battlefield, out of reach', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 3, gy: 5 } }); startRound(f);
    await castAt('Etherealness', [ARIA], 7);
    assert.ok(isVanished(SLUG, ARIA), 'gone to the Ethereal');
    f.teardown();
  });

  for (const [spell, ask, re] of [
    ["Mordenkainen's Magnificent Mansion", 'a door in the cliff face, for the whole party', /door in the cliff face/],
    ['Plane Shift', 'the City of Brass, all of us', /City of Brass/],
    ['Teleport', 'the guildhall in Varr, very familiar', /guildhall in Varr/],
  ] as const) {
    check(`${spell}: the DM is told where`, async () => {
      await resetSlots(); chats.length = 0;
      await castAt(spell, [], 7, { question: ask });
      assert.ok(dm(re), chats.join(' | '));
    });
  }
});
