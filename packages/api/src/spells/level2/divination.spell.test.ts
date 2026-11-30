import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { applyLongRest } from '@/rest.ts';
import { breakConcentration } from '@/combat/runtime/concentration.ts';
import { applyCondition, clearCondition } from '@/combat/runtime/statusEffects.ts';
import { hiddenFrom, invisibleModeSources } from '@/combat/runtime/invisibility.ts';
import { advanceClock } from '@/effects.ts';
import { OMENS, omenPrompt, readOmen } from '@/combat/runtime/augury.ts';
import { blocked, hpOf, bootFixture, castAt, chats, check, clearWall, concentrationOf, dungeon, fight, idOf, withWall, resetSlots, SLUG, setLevel, shutdownFixture, slotsUsed, startRound, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const sheet = async () => (await getCharacter(SLUG, ARIA))!;
const fresh = async () => { await resetSlots(); await updateCharacter(SLUG, ARIA, c => ({ ...c, spellCastsSinceLongRest: {} })); };

describe('Level 2 divination', () => {
  beforeAll(async () => {
    await bootFixture('level2-divination');
    await setLevel(5);
    await resetSlots();
  });
  afterAll(shutdownFixture);

  const augury = (question?: string) => castAt('Augury', [ARIA], 2, question === undefined ? {} : { question });
  const lastLine = () => chats.at(-1) ?? '';

  check('Augury: names the plan and asks the DM for an omen; a reply that is not one of the four omens is "no answer", never a guess', async () => {
    await fresh();
    chats.length = 0;
    await withDice(0.5, () => augury('We open the sealed door at the end of the hall.'));
    assert.match(lastLine(), /casts Augury about "We open the sealed door at the end of the hall\." — the signs are unclear/, 'the stub DM gives no omen');
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    assert.strictEqual((await sheet()).spellCastsSinceLongRest?.Augury, 1);
  });

  check('Augury: refused, nothing spent — with no plan to ask about, or in a fight (a minute of casting)', async () => {
    await fresh();
    blocked.length = 0;
    await augury();
    await augury('   ');
    const f = fight({ z1: { gx: 9, gy: 5 } }); startRound(f);
    await augury('We charge.');
    f.teardown();
    assert.strictEqual(blocked.length, 3, blocked.join(' | '));
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0]);
    assert.strictEqual((await sheet()).spellCastsSinceLongRest?.Augury ?? 0, 0);
  });

  check('Augury: each cast after the first before a Long Rest has a cumulative 25% chance of no answer; a Long Rest starts it over', async () => {
    await fresh();
    await withDice(0.5, () => augury('We take the left passage.'));
    chats.length = 0;
    await withDice(0.2, () => augury('We take the right passage.')); // 2nd: 25% — a roll of 0.2 is under it
    assert.match(lastLine(), /no answer comes\.$/);
    assert.doesNotMatch(lastLine(), /unclear/, 'the no-answer chance, not the DM');
    await resetSlots();
    await withDice(0.3, () => augury('We wait here.')); // 3rd: 50% — 0.3 is under it
    assert.match(lastLine(), /— no answer comes\.$/);
    await resetSlots();
    await withDice(0.8, () => augury('We go back.')); // 4th: 75% — 0.8 clears it, the DM is asked
    assert.match(lastLine(), /unclear/);
    assert.strictEqual((await sheet()).spellCastsSinceLongRest?.Augury, 4);
    await updateCharacter(SLUG, ARIA, c => ({ ...c, ...applyLongRest(c, true) }));
    assert.deepStrictEqual((await sheet()).spellCastsSinceLongRest, {}, 'a Long Rest empties the count');
  });

  check('Augury: the omen reader takes only the four omens (any case), and the prompt carries the plan and the facts', async () => {
    assert.deepStrictEqual(OMENS.map(o => readOmen(JSON.stringify({ omen: o, reason: 'x' }))), [...OMENS]);
    assert.strictEqual(readOmen('{"omen":"weal and woe","reason":"r"}'), 'Weal and woe');
    assert.strictEqual(readOmen('```json\n{"omen": "Woe", "reason": "a trap"}\n```'), 'Woe', 'fenced JSON');
    for (const bad of ['{"omen":"Good"}', '{"result":"Weal"}', 'Weal', '', 'not json']) assert.strictEqual(readOmen(bad), null, bad);
    const { system, user } = omenPrompt('We climb the tower.', 'Room: a stair with a loose step.');
    assert.match(user, /We climb the tower\./);
    assert.match(user, /loose step/);
    for (const o of OMENS) assert.ok(system.includes(`"${o}"`), o);
  });

  const thoughts = (mode: string, targets: string[] = [ARIA]) => castAt('Detect Thoughts', targets, 2, { chosenMode: mode });
  const said = (re: RegExp) => chats.some(c => re.test(c));
  /** A thinking zombie (knows a language), a beast, and a thinker behind a wall. */
  const thinkers = () => {
    const f = fight({ z1: { gx: 5, gy: 5 }, wolf: { gx: 2, gy: 8 }, z3: { gx: 2, gy: 1 } }, false, {}, { types: { wolf: 'Beast' } });
    f.z.z1!.creature!.languages = ['Common']; f.z.z3!.creature!.languages = ['Common'];
    startRound(f);
    return f;
  };
  const wall: [number, number][] = [[1, 3], [2, 3], [3, 3]];

  check('Detect Thoughts (Sense Thoughts): the thinking creatures within 30 ft — not a beast with no language, not one behind a wall; she concentrates', async () => {
    await fresh(); chats.length = 0;
    withWall(wall);
    try {
      const f = thinkers();
      await thoughts('Sense Thoughts');
      assert.ok(said(/you sense a thinking mind \(z1\), 15 ft east/), chats.join(' | '));
      assert.ok(!said(/\(wolf\)/), 'a Beast knows no language');
      assert.ok(!said(/\(z3\)/), 'blocked by the wall');
      assert.strictEqual((await concentrationOf())?.spellName, 'Detect Thoughts');
      assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
      await breakConcentration(SLUG, ARIA); f.teardown();
    } finally { clearWall(wall); }
  });

  check('Detect Thoughts (Read Thoughts): the DM is told to give what is most on its mind; a beast gives nothing; out of 30 ft is refused', async () => {
    await fresh(); chats.length = 0;
    const f = thinkers();
    f.z.z1!.creature!.languages = ['Common'];
    await thoughts('Read Thoughts', ['z1']);
    assert.ok(said(/reads z1's surface thoughts/), chats.join(' | '));
    await breakConcentration(SLUG, ARIA); await resetSlots(); f.aria.refillResources(); chats.length = 0;
    await thoughts('Read Thoughts', ['wolf']);
    assert.ok(said(/learns nothing from wolf/), chats.join(' | '));
    await breakConcentration(SLUG, ARIA); await resetSlots(); f.aria.refillResources();
    dungeon.positions!.z1 = { gx: 9, gy: 5 }; blocked.length = 0;
    await thoughts('Read Thoughts', ['z1']);
    assert.strictEqual(blocked.length, 1, 'z1 is 35 ft away');
    f.teardown();
  });

  check('Detect Thoughts (Probe Deeper): a later Magic action at no slot — a failed Wis save gives the DM more; a made save ends the spell; never before reading it', async () => {
    await fresh(); chats.length = 0;
    const f = thinkers();
    blocked.length = 0;
    await thoughts('Probe Deeper', ['z1']);
    assert.strictEqual(blocked.length, 1, 'nothing read yet: refused');
    await thoughts('Read Thoughts', ['z1']);
    startRound(f, 2);
    await withDice(0, () => thoughts('Probe Deeper', ['z1']));
    assert.ok(said(/probes z1's mind/), chats.join(' | '));
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], 'only the first casting took a slot');
    assert.ok(!f.aria.hasResource('action'), 'the probe is her Action');
    assert.strictEqual((await concentrationOf())?.spellName, 'Detect Thoughts', 'still held');
    startRound(f, 3);
    await withDice(0.999, () => thoughts('Probe Deeper', ['z1']));
    assert.strictEqual(await concentrationOf(), undefined, 'z1 saved: the spell ends');
    f.teardown();
  });

  const trap = (id: string, x: number, y: number, trap: Record<string, unknown>) => {
    dungeon.entities = dungeon.entities.filter(e => e.id !== id);
    dungeon.entities.push({ id, type: 'trap', name: 'Trap', x, y, discovered: false, trap } as never);
  };
  const clearTraps = () => { dungeon.entities = dungeon.entities.filter(e => e.type !== 'trap'); };

  check('Find Traps: tells her there are traps in sight within 120 ft and what kind of danger each is — not where; one behind a wall is missed', async () => {
    await fresh(); chats.length = 0;
    dungeon.positions = { Aria: { gx: 2, gy: 5 }, Bex: { gx: 2, gy: 6 } };
    const wall: [number, number][] = [[10, 4], [10, 5], [10, 6], [11, 4], [11, 6], [12, 4], [12, 6]];
    withWall(wall);
    try {
      trap('t-spike', 8, 5, { effects: [{ type: 'damage', damageType: 'Piercing' }], save: { ability: 'dex', dc: 13, halfOnSave: true } });
      trap('t-seal', 5, 1, { kind: 'seal', effects: [] });
      trap('t-hidden', 11, 5, { effects: [{ type: 'damage', damageType: 'Fire' }] });
      await castAt('Find Traps', [ARIA], 2);
      const line = chats.find(c => c.startsWith('Find Traps')) ?? '';
      assert.match(line, /2 traps/, line);
      assert.match(line, /Piercing/);
      assert.match(line, /seal/);
      assert.doesNotMatch(line, /Fire/, 'the one behind the wall');
      assert.doesNotMatch(line, /\d+ ft|north|south|east|west/, 'no location');
      assert.ok(dungeon.entities.filter(e => e.type === 'trap').every(e => !e.discovered), 'not revealed on the map');
      assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    } finally { clearWall(wall); clearTraps(); }
  });

  check('Find Traps: nothing in range says so; in a fight it costs her Action', async () => {
    await fresh(); chats.length = 0; clearTraps();
    const f = fight({ z1: { gx: 12, gy: 8 } }); startRound(f);
    await castAt('Find Traps', [ARIA], 2);
    assert.ok(chats.some(c => /Find Traps: you sense no trap/.test(c)), chats.join(' | '));
    assert.ok(!f.aria.hasResource('action'));
    f.teardown();
  });

  const placed = (id: string, type: string, name: string, x: number, y: number, extra: Record<string, unknown> = {}) => {
    dungeon.entities = dungeon.entities.filter(e => e.id !== id);
    dungeon.entities.push({ id, type, name, x, y, discovered: false, ...extra } as never);
  };
  const clearPlaced = (ids: string[]) => { dungeon.entities = dungeon.entities.filter(e => !ids.includes(e.id)); };
  const locate = (spell: string, question?: string) => castAt(spell, [ARIA], 2, question === undefined ? {} : { question });

  check('Locate Animals or Plants: the direction and distance to the closest Beast or Plant of the kind named; a kind not on the map goes to the DM', async () => {
    await fresh(); chats.length = 0;
    dungeon.positions = { Aria: { gx: 2, gy: 5 }, Bex: { gx: 2, gy: 6 } };
    placed('rat1', 'creature', 'Giant Rat', 12, 1, { statBlock: { creatureType: 'Beast', attacks: [] } });
    placed('rat2', 'creature', 'Giant Rat', 8, 5, { statBlock: { creatureType: 'Beast', attacks: [] } });
    placed('gob', 'creature', 'Goblin Scout', 4, 5, { statBlock: { creatureType: 'Humanoid', attacks: [] } });
    try {
      await locate('Locate Animals or Plants', 'giant rats');
      assert.ok(chats.some(c => /closest Giant Rat is 30 ft east/.test(c)), chats.join(' | '));
      chats.length = 0;
      await resetSlots();
      await locate('Locate Animals or Plants', 'goblin');
      assert.ok(chats.some(c => /no goblin .*on this map.*\(DM:/.test(c)), 'a Humanoid is not a Beast or Plant: ' + chats.join(' | '));
      blocked.length = 0;
      await resetSlots();
      await locate('Locate Animals or Plants');
      assert.strictEqual(blocked.length, 1, 'it needs a kind to look for');
    } finally { clearPlaced(['rat1', 'rat2', 'gob']); }
  });

  check('Locate Object: the direction (not the distance) to the nearest object of the kind named, inside a container too; she concentrates; nothing on the map goes to the DM', async () => {
    await fresh(); chats.length = 0;
    dungeon.positions = { Aria: { gx: 2, gy: 5 }, Bex: { gx: 2, gy: 6 } };
    placed('chest1', 'loot', 'Old Chest', 2, 1, { contents: ['a silver locket', '20 gp'] });
    placed('anvil', 'object', 'Iron Anvil', 9, 9);
    try {
      await locate('Locate Object', 'a silver locket');
      const line = chats.find(c => c.startsWith('Locate Object')) ?? '';
      assert.match(line, /silver locket.* to the north/, line);
      assert.doesNotMatch(line, /\d+ ft/, 'direction only');
      assert.strictEqual((await concentrationOf())?.spellName, 'Locate Object');
      await breakConcentration(SLUG, ARIA); await resetSlots(); chats.length = 0;
      await locate('Locate Object', 'anvil');
      assert.ok(chats.some(c => /Iron Anvil.* to the southeast/.test(c)), chats.join(' | '));
      await breakConcentration(SLUG, ARIA); await resetSlots(); chats.length = 0;
      await locate('Locate Object', 'crown');
      assert.ok(chats.some(c => /no crown .*on this map.*\(DM:/.test(c)), chats.join(' | '));
      await breakConcentration(SLUG, ARIA);
    } finally { clearPlaced(['chest1', 'anvil']); }
  });

  check('Mind Spike: Wis save, 3d8 Psychic (half on a success), +1d8 a slot level; a failed save means it can\'t hide from her — Invisible does nothing against her — while she concentrates', async () => {
    await fresh();
    const f = fight({ z1: { gx: 8, gy: 5 }, z2: { gx: 9, gy: 2 }, a1: { gx: 3, gy: 6 } }, false, {}, { allies: ['a1'] }); startRound(f);
    await withDice(0, () => castAt('Mind Spike', ['z1'], 2));
    assert.strictEqual(hpOf(f, 'z1'), 97, 'failed: 3d8 at 1s');
    await applyCondition(SLUG, 'z1', 'Invisible', 'z1');
    assert.strictEqual(hiddenFrom(SLUG, ARIA, 'z1'), false, 'she always knows where it is');
    assert.ok(!invisibleModeSources(SLUG, ARIA, 'z1').length, 'no Disadvantage for her against it');
    assert.strictEqual(hiddenFrom(SLUG, 'a1', 'z1'), true, 'an ally of hers still cannot see it');
    await breakConcentration(SLUG, ARIA);
    assert.strictEqual(hiddenFrom(SLUG, ARIA, 'z1'), true, 'the spell over, it is hidden from her again');
    await resetSlots(); f.aria.refillResources();
    await withDice(0.999, () => castAt('Mind Spike', ['z2'], 3));
    assert.strictEqual(hpOf(f, 'z2'), 100 - 16, 'saved: half of 4d8 at max (32)');
    await applyCondition(SLUG, 'z2', 'Invisible', 'z2');
    assert.strictEqual(hiddenFrom(SLUG, ARIA, 'z2'), true, 'a made save gives her nothing');
    await clearCondition(SLUG, 'z1', 'Invisible'); await clearCondition(SLUG, 'z2', 'Invisible');
    await breakConcentration(SLUG, ARIA); f.teardown();
  });

  check('See Invisibility: for an hour she sees Invisible creatures as if they were visible (no Disadvantage, she can aim at them); not while Blinded', async () => {
    await fresh();
    const f = fight({ z1: { gx: 8, gy: 5 } }); startRound(f);
    await applyCondition(SLUG, 'z1', 'Invisible', 'z1');
    assert.strictEqual(hiddenFrom(SLUG, ARIA, 'z1'), true);
    await castAt('See Invisibility', [ARIA], 2);
    assert.strictEqual(hiddenFrom(SLUG, ARIA, 'z1'), false);
    assert.deepStrictEqual(invisibleModeSources(SLUG, ARIA, 'z1').map(m => m.label), [], 'neither side gains the Invisible edge');
    await applyCondition(SLUG, ARIA, 'Blinded', 'z1');
    assert.strictEqual(hiddenFrom(SLUG, ARIA, 'z1'), true, 'Blinded sees nothing');
    await clearCondition(SLUG, ARIA, 'Blinded');
    await advanceClock(SLUG, 3601);
    assert.strictEqual(hiddenFrom(SLUG, ARIA, 'z1'), true, 'an hour later it has ended');
    await clearCondition(SLUG, 'z1', 'Invisible'); f.teardown();
  });
});
