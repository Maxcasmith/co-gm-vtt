import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { livingOpposing } from '@/combat/ai/planEvaluator.ts';
import { updateCharacter } from '@/storage.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { applyDamageToCreature } from '@/combat/runtime/damage.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { rollSkillCheck } from '@/combat/runtime/rolls.ts';
import { getStateEngine } from '@/state.ts';
import { blocked, bootFixture, castAt, chats, check, conditionsOf, dungeon, fight, idOf, startRound, withDice, SLUG, resetSlots, setLevel, shutdownFixture, slotsUsed } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');

describe('Level 2 enchantment', () => {
  beforeAll(async () => {
    await bootFixture('level2-enchantment');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  const message = 'To the miller in Oakford: the bridge is out, take the ford.';

  check('Animal Messenger: the DM is handed the message, her save DC and how long the beast travels (24 hours from a 2nd-level slot)', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Animal Messenger', [ARIA], 2, { question: message });
    const line = chats.find(c => c.includes('Animal Messenger')) ?? '';
    assert.match(line, /bridge is out/, line);
    assert.match(line, /DC 14 Charisma/, 'her spell save DC: 8 + 3 + 3');
    assert.match(line, /24 hours/);
    assert.match(line, /Tiny Beast/);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
  });

  check('Animal Messenger: each slot level above 2nd adds 48 hours; with no message it is refused, nothing spent', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Animal Messenger', [ARIA], 3, { question: message });
    assert.ok(chats.some(c => /72 hours/.test(c)), chats.join(' | '));
    await resetSlots(); blocked.length = 0;
    await castAt('Animal Messenger', [ARIA], 2);
    assert.strictEqual(blocked.length, 1);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
  });

  /** Who `id` would pick to fight. */
  const foesOf = (f: ReturnType<typeof fight>, id: string) => livingOpposing({ cid: SLUG, actor: f.z[id]!, positions: dungeon.positions as never, allParticipants: f.enc.turnOrder, round: 1 }).map(p => p.id).sort();
  const calm = (mode: string, ids: string[]) => withDice(0, () => castAt('Calm Emotions', ids, 2, { chosenMode: mode, originGx: 7, originGy: 5 }));
  const crowd = () => {
    const f = fight({ z1: { gx: 7, gy: 5 }, z2: { gx: 8, gy: 5 }, wolf: { gx: 7, gy: 6 } }, true, {}, { types: { z1: 'Humanoid', z2: 'Humanoid', wolf: 'Beast' } });
    startRound(f);
    return f;
  };

  check('Calm Emotions (Indifference): a Humanoid that fails its Charisma save stops counting her side as foes; a Beast in the sphere is untouched', async () => {
    await resetSlots();
    const f = crowd();
    await calm('Indifference', ['z1', 'wolf']);
    assert.deepStrictEqual(foesOf(f, 'z1'), [], 'z1 has no one of hers to fight');
    assert.deepStrictEqual(foesOf(f, 'wolf'), [ARIA, idOf('Bex')].sort(), 'Humanoids only');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await breakConcentration(SLUG, ARIA);
    assert.deepStrictEqual(foesOf(f, 'z1'), [ARIA, idOf('Bex')].sort(), 'the spell over, it is hostile again');
    f.teardown();
  });

  check('Calm Emotions (Indifference): it ends when the creature takes damage, or sees an ally of its take damage', async () => {
    await resetSlots();
    const f = crowd();
    await calm('Indifference', ['z1', 'z2']);
    assert.deepStrictEqual([foesOf(f, 'z1'), foesOf(f, 'z2')], [[], []]);
    await applyDamageToCreature(SLUG, 'z1', 3, { sourceId: idOf('Bex') });
    assert.deepStrictEqual(foesOf(f, 'z1'), [ARIA, idOf('Bex')].sort(), 'hurt: hostile again');
    assert.deepStrictEqual(foesOf(f, 'z2'), [ARIA, idOf('Bex')].sort(), 'its ally beside it was hurt: hostile again');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Calm Emotions (Calm): Immunity to Charmed and Frightened, and a Frightened it had is gone', async () => {
    await resetSlots();
    const f = crowd();
    await applyCondition(SLUG, 'z1', 'Frightened', ARIA);
    await calm('Calm', ['z1']);
    assert.ok(!conditionsOf(f, 'z1').includes('Frightened'), 'suppressed');
    await applyCondition(SLUG, 'z1', 'Charmed', ARIA);
    assert.ok(!conditionsOf(f, 'z1').includes('Charmed'), 'immune');
    assert.deepStrictEqual(foesOf(f, 'z1'), [ARIA, idOf('Bex')].sort(), 'still hostile — that is the other effect');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  const perceptionMod = async (id: string) => (await withDice(0.5, () => rollSkillCheck(SLUG, id, 'Perception', 10))).breakdown?.modifiers.find(m => m.label.startsWith('Enthrall'))?.value;

  check('Enthrall: in a fight everyone she is fighting succeeds automatically; a creature of her own side that fails takes -10 to Perception checks', async () => {
    await resetSlots();
    const f = fight({ z1: { gx: 7, gy: 5 } }, true); startRound(f);
    await updateCharacter(SLUG, idOf('Bex'), c => ({ ...c, stats: { ...c.stats, wis: 1 } }));
    await withDice(0, () => castAt('Enthrall', ['z1', idOf('Bex')], 2));
    assert.strictEqual(await perceptionMod('z1'), undefined, 'z1 is fighting her: automatic success');
    assert.strictEqual(await perceptionMod(idOf('Bex')), -10, 'Bex failed');
    assert.strictEqual((await withDice(0.5, () => rollSkillCheck(SLUG, idOf('Bex'), 'Stealth', 10))).breakdown?.modifiers.some(m => m.label.startsWith('Enthrall')), false, 'Perception only');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await updateCharacter(SLUG, idOf('Bex'), c => ({ ...c, stats: { ...c.stats, wis: 10 } }));
    f.teardown();
  });

  check('Enthrall: out of a fight the DM is handed the DC and what it does', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Enthrall', [ARIA], 2);
    const line = chats.find(c => c.includes('Enthrall')) ?? '';
    assert.match(line, /DC 14 Wisdom/, line);
    assert.match(line, /-10/);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
  });

  const people = () => {
    const pos: Record<string, { gx: number; gy: number }> = { h1: { gx: 6, gy: 5 }, h2: { gx: 7, gy: 5 }, beast: { gx: 6, gy: 6 } };
    const f = fight(pos, false, {}, { types: { h1: 'Humanoid', h2: 'Humanoid', beast: 'Beast' } });
    startRound(f);
    return f;
  };
  const paralyzed = (f: ReturnType<typeof fight>, id: string) => conditionsOf(f, id).includes('Paralyzed');
  const endOf = (id: string) => getStateEngine(SLUG).trigger('afterTurn', { participantId: id, participantName: id, isPlayer: false, round: 1 });

  check('Hold Person: a Humanoid that fails its Wis save is Paralyzed, and repeats the save at the end of each of its turns — a success ends it', async () => {
    await resetSlots();
    const f = people();
    await withDice(0, () => castAt('Hold Person', ['h1'], 2));
    assert.ok(paralyzed(f, 'h1'));
    await withDice(0, () => endOf('h1'));
    assert.ok(paralyzed(f, 'h1'), 'failed again: still held');
    await withDice(0.999, () => endOf('h1'));
    assert.ok(!paralyzed(f, 'h1'), 'saved: free');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Hold Person: one more Humanoid per slot level above 2nd; and it all ends with her concentration', async () => {
    await resetSlots();
    const f = people();
    await withDice(0, () => castAt('Hold Person', ['h1', 'h2'], 3));
    assert.ok(paralyzed(f, 'h1') && paralyzed(f, 'h2'), 'a 3rd-level slot: two');
    await breakConcentration(SLUG, ARIA);
    assert.ok(!paralyzed(f, 'h1') && !paralyzed(f, 'h2'));
    await resetSlots(); f.aria.refillResources();
    await withDice(0, () => castAt('Hold Person', ['h1', 'h2'], 2));
    assert.deepStrictEqual([paralyzed(f, 'h1'), paralyzed(f, 'h2')], [true, false], 'a 2nd-level slot: just one');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Hold Person: a creature that is not a Humanoid is refused, nothing spent', async () => {
    await resetSlots();
    const f = people();
    blocked.length = 0;
    await withDice(0, () => castAt('Hold Person', ['beast'], 2));
    assert.strictEqual(blocked.length, 1);
    assert.ok(!paralyzed(f, 'beast'));
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.teardown();
  });

  const suggestion = 'Put down your spear and go guard the stairs.';
  const charmed = (f: ReturnType<typeof fight>, id: string) => conditionsOf(f, id).includes('Charmed');

  check('Suggestion: a creature that fails its Wis save is Charmed and the DM is told the suggestion; damage from her or an ally ends it', async () => {
    await resetSlots(); chats.length = 0;
    const f = fight({ g1: { gx: 5, gy: 5 } }, true, {}, { types: { g1: 'Humanoid' } }); startRound(f);
    f.z.g1!.creature!.languages = ['Common'];
    await withDice(0, () => castAt('Suggestion', ['g1'], 2, { question: suggestion }));
    assert.ok(charmed(f, 'g1'));
    assert.ok(chats.some(c => c.includes(suggestion) && /DM:/.test(c)), chats.join(' | '));
    await applyDamageToCreature(SLUG, 'g1', 2, { sourceId: idOf('Bex') });
    assert.ok(!charmed(f, 'g1'), 'her ally hurt it: the charm ends');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('Suggestion: refused, nothing spent — with no suggestion, or at a creature that can’t understand her', async () => {
    await resetSlots(); blocked.length = 0;
    const f = fight({ g1: { gx: 5, gy: 5 }, wolf: { gx: 5, gy: 6 } }, false, {}, { types: { g1: 'Humanoid', wolf: 'Beast' } }); startRound(f);
    f.z.g1!.creature!.languages = ['Common'];
    await castAt('Suggestion', ['g1'], 2);
    await castAt('Suggestion', ['wolf'], 2, { question: suggestion });
    assert.strictEqual(blocked.length, 2, blocked.join(' | '));
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    f.teardown();
  });

  check('Suggestion: out of a fight the DM is handed the suggestion and the DC', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Suggestion', [ARIA], 2, { question: suggestion });
    assert.ok(chats.some(c => c.includes(suggestion) && /DC 14 Wisdom/.test(c)), chats.join(' | '));
    await breakConcentration(SLUG, ARIA);
  });

  check('Zone of Truth: the DM is handed the zone — her DC, the 15 ft sphere, 10 minutes, and that she learns who saved; in a fight too', async () => {
    await resetSlots(); chats.length = 0;
    await castAt('Zone of Truth', [ARIA], 2);
    const line = chats.find(c => c.includes('Zone of Truth')) ?? '';
    assert.match(line, /DC 14 Charisma/, line);
    assert.match(line, /15-foot/);
    assert.match(line, /10 minutes/);
    assert.match(line, /lie/);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    await resetSlots(); chats.length = 0;
    await castAt('Zone of Truth', [ARIA], 2);
    assert.ok(chats.some(c => /DC 14 Charisma/.test(c)), 'cast in a fight it is the same ruling');
    assert.ok(!f.aria.hasResource('action'));
    f.teardown();
  });
});
