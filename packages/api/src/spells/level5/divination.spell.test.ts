import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { AFTER_REST } from '@/restHooks.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { SLUG, bootFixture, castAt, chats, check, concentrationOf, fight, hasCondition, idOf, resetSlots, setLevel, shutdownFixture, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const slot5 = async () => (await getCharacter(SLUG, ARIA))?.spellSlotsUsed?.[4] ?? 0;
const dm = (re: RegExp) => chats.some(c => re.test(c) && /DM:/.test(c));

describe('Level 5 divination', () => {
  beforeAll(async () => {
    await bootFixture('level5-divination');
    await setLevel(9);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  check('Commune: three yes-or-no questions to her deity, answered truly by the DM; a second casting before a Long Rest has a 25% chance of no answer; not in a fight', async () => {
    await resetSlots(); chats.length = 0;
    await updateCharacter(SLUG, ARIA, c => ({ ...c, spellCastsSinceLongRest: {} }));
    await castAt('Commune', [], 5, { question: 'Is the vault beneath the abbey? Is it guarded? Will we need the key?' });
    assert.ok(dm(/vault beneath the abbey/), chats.join(' | '));
    await resetSlots(); chats.length = 0;
    await withDice(0.1, () => castAt('Commune', [], 5, { question: 'Is the abbot lying?' }));
    assert.ok(chats.some(c => /no answer/.test(c)), 'the second casting: no answer (0.1 < 25%)');
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    await resetSlots();
    await castAt('Commune', [], 5, { question: 'Will we win?' });
    assert.strictEqual(await slot5(), 0, 'refused in a fight');
    f.teardown();
  });

  check('Commune with Nature: she learns three facts of her choice about the land around her — the DM is told; not in a fight', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Commune with Nature', [], 5, { question: 'settlements, water, and any powerful fiend' });
    assert.ok(dm(/settlements, water, and any powerful fiend/), chats.join(' | '));
  });

  check('Contact Other Plane: her own DC 15 Int save — made, the DM answers five questions in a word each', async () => {
    await resetSlots(); chats.length = 0;
    await withDice(0.999, () => castAt('Contact Other Plane', [], 5, { question: 'Where is the lich’s phylactery?' }));
    assert.ok(dm(/lich.s phylactery/), chats.join(' | '));
    assert.ok(!(await hasCondition(ARIA, 'Incapacitated')));
  });

  check('Contact Other Plane: a failed save — 6d6 Psychic and Incapacitated until she finishes a Long Rest; no answers', async () => {
    await resetSlots(); chats.length = 0;
    await updateCharacter(SLUG, ARIA, c => ({ ...c, currentHp: 40 }));
    await withDice(0, () => castAt('Contact Other Plane', [], 5, { question: 'Where is the lich’s phylactery?' })); // 6d6 at 1s = 6
    assert.strictEqual((await getCharacter(SLUG, ARIA))?.currentHp, 34);
    assert.ok(await hasCondition(ARIA, 'Incapacitated'), 'her mind breaks');
    assert.ok(!dm(/lich.s phylactery/), 'no answers');
    const char = (await getCharacter(SLUG, ARIA))!;
    for (const h of AFTER_REST) await h({ campaignId: SLUG, char, restType: 'short', party: [char], outcome: {} } as never);
    assert.ok(await hasCondition(ARIA, 'Incapacitated'), 'a Short Rest isn’t enough');
    for (const h of AFTER_REST) await h({ campaignId: SLUG, char, restType: 'long', party: [char], outcome: {} } as never);
    assert.ok(!(await hasCondition(ARIA, 'Incapacitated')), 'a Long Rest ends it');
    await updateCharacter(SLUG, ARIA, c => ({ ...c, currentHp: 40 }));
  });

  check('Legend Lore: she names a famous thing and the DM tells its lore; ten minutes, so not in a fight', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Legend Lore', [], 5, { question: 'the Crown of Horns' });
    assert.ok(dm(/the Crown of Horns/), chats.join(' | '));
  });

  check('Scrying: she names the creature or place and her ties to it; the DM rolls its Wis save at her DC with the modifiers; held by concentration', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Scrying', [], 5, { question: 'the baron — met him, have his signet' });
    assert.ok(chats.some(c => /the baron/.test(c) && /DM:/.test(c) && /DC \d+/.test(c)), chats.join(' | '));
    assert.strictEqual((await concentrationOf())?.spellName, 'Scrying');
    await breakConcentration(SLUG, ARIA);
  });

  check('Telepathic Bond: up to eight willing creatures linked for an hour — the DM is told who', async () => {
    await resetSlots(); chats.length = 0;
    await castAt("Rary's Telepathic Bond", [], 5, { question: 'the whole party and the guide' });
    assert.ok(dm(/the whole party and the guide/), chats.join(' | '));
  });
});
