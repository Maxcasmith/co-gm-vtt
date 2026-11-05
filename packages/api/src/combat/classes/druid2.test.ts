// Druid level 2 — Wild Companion (Find Familiar for a Wild Shape use, no Material, a Fey gone at a Long Rest) and Wild
// Shape (a known Beast form swapped onto the sheet; combat and exploration), on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/classes/druid2.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { calcACBreakdown, castingBlocker, characterSize, levelUpSections, WILD_SHAPE_KEY, ALL_SOURCES } from 'shared';
import { getCharacter, updateCharacter, loadPartyAllies, savePartyAllies } from '@/storage.ts';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import { applyDamageToPlayer } from '@/combat/runtime/damage.ts';
import { resolveRest } from '@/socketHandlers/rest.ts';
import { Round } from '@/domain/encounter.ts';
import { runManoeuvres } from '@/combat/tactics/executionLoop.ts';
import { runCombatCommands } from '@/socketHandlers/chat.ts';
import { SLUG, aria, bootFixture, castAt, check, dungeon, fight, idOf, shutdownFixture, sleep, swings, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const blocked: string[] = [];
const druidStats = { str: 10, dex: 12, con: 14, int: 10, wis: 16, cha: 8 };
const asDruid = (level: number, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => {
  const { wildShape: _w, ...rest } = c;
  return {
    ...rest, class: 'Druid', level, classes: [{ class: 'Druid', level }], proficiencyBonus: 2, stats: druidStats, speed: 30,
    resourceUses: {}, conditions: [], spellSlotsUsed: [], tempHp: 0, exhaustion: 0, deathState: undefined, deathSaves: undefined, currentHp: 40, maxHp: 40,
    spellSources: { ...(c.spellSources ?? {}), 'Find Familiar': 'Wild Companion' },
    featureChoices: { [WILD_SHAPE_KEY]: ['Wolf', 'Cat', 'Boar', 'Giant Crab'] },
    inventory: (c.inventory ?? []).filter(i => i.name !== 'Incense' && i.id !== 'wild-shape-attack'), equipment: { mainHand: 'longsword' }, ...extra,
  } as Character;
});
const char = async () => (await getCharacter(SLUG, ARIA))!;
const wsLeft = async () => (await char()).resourceUses?.['wildShape'] ?? 2;
function onMyTurn(f: ReturnType<typeof fight>) {
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
}
const use = async (abilityKey: string, chosenItem?: string) => {
  aria.emit('combat:ability:use', { casterId: ARIA, casterName: 'Aria', abilityKey, targetId: ARIA, ...(chosenItem ? { chosenItem } : {}) });
  await sleep(800);
};
const familiar = { name: 'Bramble', description: 'A mossy hare.', beast: 'Cat', kind: 'Fiend' };

describe('Druid 2', () => {
  beforeAll(async () => {
    await bootFixture('druid2');
    aria.on('combat:attack:blocked', ({ reason }: { reason: string }) => blocked.push(reason));
  });
  afterAll(shutdownFixture);

  // ── Wild Companion ──
  check('Wild Companion: Find Familiar for a Wild Shape use — no slot, no incense needed — and it is a Fey whatever was picked', async () => {
    await asDruid(2); await savePartyAllies(SLUG, []);
    const f = fight({ z1: { gx: 12, gy: 8 } }); onMyTurn(f);
    await castAt('Find Familiar', [ARIA], 1, { chosenFamiliar: familiar });
    const pet = (await loadPartyAllies(SLUG)).find(a => a.name === 'Bramble');
    assert.ok(pet, `summoned: ${blocked.at(-1)}`);
    assert.strictEqual(pet.creatureType, 'Fey');
    assert.strictEqual(pet.endsOnLongRest, true);
    assert.strictEqual(await wsLeft(), 1, 'a Wild Shape use paid for it');
    assert.deepStrictEqual((await char()).spellSlotsUsed ?? [], [], 'no slot');
    await savePartyAllies(SLUG, []); f.teardown();
  });

  check('Wild Companion: with no Wild Shape uses left it takes a slot; with neither, it is refused', async () => {
    await asDruid(2, { resourceUses: { wildShape: 0 } }); await savePartyAllies(SLUG, []);
    const f = fight({ z1: { gx: 12, gy: 8 } }); onMyTurn(f);
    await castAt('Find Familiar', [ARIA], 1, { chosenFamiliar: familiar });
    assert.strictEqual((await char()).spellSlotsUsed?.[0], 1, 'a level 1 slot');
    await savePartyAllies(SLUG, []);
    await asDruid(2, { resourceUses: { wildShape: 0 }, spellSlotsUsed: [3] });
    f.aria.refillResources();
    await castAt('Find Familiar', [ARIA], 1, { chosenFamiliar: familiar });
    assert.deepStrictEqual(await loadPartyAllies(SLUG), [], 'nothing to pay with');
    f.teardown();
  });

  check('Wild Companion: the familiar is gone after a Long Rest; a Wizard\'s own Find Familiar still needs its incense', async () => {
    await asDruid(2); await savePartyAllies(SLUG, []);
    let f = fight({ z1: { gx: 12, gy: 8 } }); onMyTurn(f);
    await castAt('Find Familiar', [ARIA], 1, { chosenFamiliar: familiar });
    f.teardown();
    assert.strictEqual((await loadPartyAllies(SLUG)).length, 1);
    await resolveRest(SLUG, new Map([[ARIA, { resting: true, restType: 'long', hitDiceSpent: 0 }]]));
    await sleep(500);
    assert.deepStrictEqual(await loadPartyAllies(SLUG), [], 'vanished at the Long Rest');
    await asDruid(5, { class: 'Wizard', classes: [{ class: 'Wizard', level: 5 }], spellSources: { 'Find Familiar': 'Wizard' } });
    f = fight({ z1: { gx: 12, gy: 8 } }); onMyTurn(f);
    blocked.length = 0;
    await castAt('Find Familiar', [ARIA], 1, { chosenFamiliar: familiar });
    assert.deepStrictEqual(await loadPartyAllies(SLUG), [], 'no incense, no familiar');
    assert.match(blocked.at(-1) ?? '', /Incense/i);
    f.teardown();
  });

  // ── Wild Shape ──
  check('Wild Shape: a Bonus Action into a known form — its Str/Dex/Con, AC, Speed, size and bite; the druid keeps her HP and Int/Wis/Cha; temp HP = Druid level', async () => {
    await asDruid(2);
    const f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await use('wildShape', 'Wolf');
    const c = await char();
    assert.strictEqual(c.wildShape?.form, 'Wolf', blocked.at(-1));
    assert.deepStrictEqual(c.stats, { str: 14, dex: 15, con: 12, int: 10, wis: 16, cha: 8 });
    assert.strictEqual(c.speed, 40);
    assert.strictEqual(calcACBreakdown(c).total, 12);
    assert.strictEqual(characterSize(c), 'Medium');
    assert.strictEqual(c.equipment?.mainHand, 'wild-shape-attack');
    assert.strictEqual(c.maxHp, 40, 'her own Hit Points');
    assert.strictEqual(f.aria.tempHp, 2, 'temp HP = Druid level');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0);
    assert.strictEqual(f.aria.actionsRemaining, 1);
    assert.strictEqual(await wsLeft(), 1);
    assert.ok(castingBlocker(c), 'no spellcasting in a Beast form');
    f.teardown();
  });

  check('Wild Shape: the Wolf\'s Bite hits at its stat block\'s +4 for 1d6+2', async () => {
    await asDruid(2);
    const f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await use('wildShape', 'Wolf');
    f.aria.refillResources();
    const bite = (await char()).inventory!.find(i => i.id === 'wild-shape-attack')!;
    await withDice(0.999, async () => { aria.emit('combat:attack', { attackerId: ARIA, attackerName: 'Aria', targetId: 'z1', weapon: bite, actionType: 'action' }); await sleep(1500); });
    const swing = swings.at(-1)!;
    assert.strictEqual(swing.breakdown.total - 20, 4, JSON.stringify(swing.breakdown.modifiers));
    assert.strictEqual(f.z.z1!.creature!.currentHp, 100 - (6 + 2) * 2, 'a natural 20: 2d6 + 2');
    f.teardown();
  });

  check('Wild Shape: Leave as a Bonus Action puts her own sheet back; no use spent', async () => {
    await asDruid(2);
    const f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await use('wildShape', 'Giant Crab');
    assert.strictEqual(calcACBreakdown(await char()).total, 15, 'the crab\'s shell, not 10 + Dex (11)');
    f.aria.refillResources();
    await use('leaveWildShape');
    const c = await char();
    assert.strictEqual(c.wildShape, undefined);
    assert.deepStrictEqual(c.stats, druidStats);
    assert.strictEqual(c.speed, 30);
    assert.strictEqual(c.equipment?.mainHand, 'longsword');
    assert.ok(!c.inventory?.some(i => i.id === 'wild-shape-attack'), 'the claw is gone');
    assert.strictEqual(f.aria.bonusActionsRemaining, 0);
    assert.strictEqual(await wsLeft(), 1, 'leaving is free');
    f.teardown();
  });

  check('Wild Shape: refused for a form she doesn\'t know, with no uses, at Druid 1; leaving when not shaped', async () => {
    await asDruid(2);
    const f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    blocked.length = 0;
    await use('wildShape', 'Riding Horse'); // learnable, not picked
    assert.strictEqual((await char()).wildShape, undefined);
    assert.match(blocked.at(-1) ?? '', /Beast form you know/);
    assert.strictEqual(f.aria.bonusActionsRemaining, 1, 'nothing spent');
    await use('leaveWildShape');
    assert.match(blocked.at(-1) ?? '', /not in Wild Shape/);
    await asDruid(2, { resourceUses: { wildShape: 0 } });
    await use('wildShape', 'Wolf');
    assert.match(blocked.at(-1) ?? '', /No uses of Wild Shape/);
    await asDruid(1);
    await use('wildShape', 'Wolf');
    assert.strictEqual((await char()).wildShape, undefined, 'Druid 1');
    f.teardown();
  });

  check('Wild Shape: ends on Incapacitated and at 0 HP', async () => {
    await asDruid(2);
    let f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await use('wildShape', 'Wolf');
    await applyCondition(SLUG, ARIA, 'Stunned', undefined);
    await sleep(300);
    assert.strictEqual((await char()).wildShape, undefined, 'Stunned');
    f.teardown();
    await asDruid(2);
    f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await use('wildShape', 'Wolf');
    await applyDamageToPlayer(SLUG, f.aria, 45); // 0 HP, not massive damage (that's 40 past 0)
    await sleep(300);
    const c = await char();
    assert.strictEqual(c.wildShape, undefined, 'dropped to 0');
    assert.deepStrictEqual(c.stats, druidStats);
    f.teardown();
  });

  check('Wild Shape: out of a fight it spends a use and no action; a rest ends it; in a fight the socket refuses', async () => {
    await asDruid(2);
    aria.emit('character:wildShape', { characterId: ARIA, form: 'Cat' });
    await sleep(600);
    let c = await char();
    assert.strictEqual(c.wildShape?.form, 'Cat', blocked.at(-1));
    assert.strictEqual(characterSize(c), 'Tiny');
    assert.strictEqual(await wsLeft(), 1);
    await resolveRest(SLUG, new Map([[ARIA, { resting: true, restType: 'short', hitDiceSpent: 1 }]]));
    await sleep(500);
    c = await char();
    assert.strictEqual(c.wildShape, undefined, 'a rest outlasts it');
    assert.deepStrictEqual(c.stats, druidStats, 'her own Con for the Hit Dice');
    const f = fight({ z1: { gx: 3, gy: 5 } });
    blocked.length = 0;
    aria.emit('character:wildShape', { characterId: ARIA, form: 'Cat' });
    await sleep(500);
    assert.match(blocked.at(-1) ?? '', /Bonus Action/);
    f.teardown();
  });

  check('Wild Shape: Druid 1 → 2 asks for four forms, CR 1/4 or less, none that fly', async () => {
    await asDruid(1, { featureChoices: {} });
    const c = await char();
    const section = levelUpSections({ character: c, classes: c.classes!, className: 'Druid', allSpells: [], enabledSources: ALL_SOURCES }, {}).find(s => s.title === 'Wild Shape Forms');
    assert.ok(section);
    assert.strictEqual(section.count, 4);
    assert.ok(section.options.some(o => o.name === 'Wolf') && section.options.every(o => !['Hawk', 'Owl', 'Bat'].includes(o.name)));
  });

  check('Wild Shape: an AI-controlled druid shapes from its tactics into its first known form, then bites', async () => {
    await asDruid(2, {
      tactics: [{ id: 'm', name: 'Beast', defaultTarget: { strategy: 'closestEnemy' }, root: { id: 'g', type: 'group', condition: { kind: 'always' }, children: [
        { id: 'w', type: 'directive', kind: 'useFeature', featureKey: 'wildShape' },
        { id: 'a', type: 'directive', kind: 'attackWithWeapon' },
      ] } }] as never,
    });
    const f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    const before = swings.length;
    await withDice(0.5, async () => runManoeuvres(SLUG, f.aria, await char(), { cid: SLUG, actor: f.aria, positions: dungeon.positions!, allParticipants: f.enc.turnOrder, round: 1 }));
    await sleep(800);
    assert.strictEqual((await char()).wildShape?.form, 'Wolf');
    assert.ok(swings.slice(before).some(s => JSON.stringify(s).includes('Wolf Bite')), 'bit with the Wolf');
    f.teardown();
  });

  check('Wild Shape by chat: "I turn into a boar" takes the form named; a form not named is the first known', async () => {
    await asDruid(2);
    let f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await runCombatCommands(SLUG, f.enc, ARIA, [{ cmd: 'feature', key: 'wildShape', on: 'self' }] as never, () => {}, () => {}, 'I turn into a boar and charge');
    await sleep(500);
    assert.strictEqual((await char()).wildShape?.form, 'Boar');
    f.teardown();
    await asDruid(2);
    f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await runCombatCommands(SLUG, f.enc, ARIA, [{ cmd: 'feature', key: 'wildShape', on: 'self' }] as never, () => {}, () => {}, 'I shift into a beast');
    await sleep(500);
    assert.strictEqual((await char()).wildShape?.form, 'Wolf');
    f.teardown();
  });
});
