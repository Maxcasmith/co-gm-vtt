// Druid level 3 — Circle of the Land: Circle of the Land Spells (land pick, always prepared, swapped on a Long Rest) and
// Land's Aid (Wild Shape use: Con-save Necrotic sphere + a heal for one ally in it), on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/classes/druid3.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character, Spell } from 'shared';
import { ALL_SOURCES, FEATURE_SPELLS, applyLevelUp, applyRestChoices, isAlwaysPrepared, levelUpSections, ownedFeatureSpells, restChoiceFeatures } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { ALL_SPELLS, findSpell } from '@/routes/spells.ts';
import { SLUG, aria, bootFixture, castAt, check, dungeon, fight, hpOf, idOf, shutdownFixture, sleep, slotsUsed, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
const LAND = 'Circle of the Land';
const asDruid = (level: number, subclass: string = LAND, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Druid', level, classes: [{ class: 'Druid', level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: level >= 5 ? 3 : 2,
  stats: { ...c.stats, wis: 16 }, resourceUses: {}, conditions: [], spellSlotsUsed: [], currentHp: 40, wildShape: undefined, ...extra,
}));
const char = async () => (await getCharacter(SLUG, ARIA))!;
const blocked: string[] = [];
/** Aria at (2,5), Bex at (2,6); z1 and z2 together at (6,5)/(6,6), z3 far off. On Aria's turn. */
function onMyTurn() {
  const f = fight({ z1: { gx: 6, gy: 5 }, z2: { gx: 6, gy: 6 }, z3: { gx: 12, gy: 2 } }, true);
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const landsAid = async (c: Character, targetIds: string[], at: { gx: number; gy: number }) => {
  const spell: Spell = FEATURE_SPELLS["Land's Aid"]!.build(c)!;
  aria.emit('combat:spell:cast', { casterId: ARIA, casterName: 'Aria', spell, slotLevel: 0, targetIds, originGx: at.gx, originGy: at.gy });
  await sleep(1500 + 500 * targetIds.length);
};
const druid2 = (extra: Partial<Character> = {}) => ({ id: 'd', name: 'Fen', class: 'Druid', level: 2, classes: [{ class: 'Druid', level: 2 }], background: 'Sage',
  stats: { str: 10, dex: 12, con: 12, int: 10, wis: 16, cha: 10 }, skillProficiencies: [], proficiencyBonus: 2, spells: ['Druidcraft', 'Guidance', 'Goodberry'],
  spellSources: { Druidcraft: 'Druid', Guidance: 'Druid', Goodberry: 'Druid' }, ...extra }) as unknown as Character;

describe('Druid 3', () => {
  beforeAll(async () => {
    await bootFixture('druid3');
    aria.on('combat:attack:blocked', ({ reason }: { reason: string }) => blocked.push(reason));
  });
  afterAll(shutdownFixture);

  // ── Circle of the Land Spells ──
  check('Circle Spells: Land at 3 asks for a land; Temperate grants Misty Step, Shocking Grasp and Sleep, always prepared', async () => {
    const c = druid2();
    const ctx = { character: c, classes: c.classes!, className: 'Druid', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES };
    const land = levelUpSections(ctx, { subclass: [LAND] }).find(s => s.title === 'Circle Land' || s.id.includes('Land'))!;
    assert.ok(land, 'a land pick');
    assert.deepStrictEqual(land.options.map(o => o.name).sort(), ['Arid', 'Polar', 'Temperate', 'Tropical']);
    const picks: Record<string, string[]> = { subclass: [LAND], [land.id]: ['Temperate'] };
    for (const s of levelUpSections(ctx, picks)) if (!picks[s.id]) picks[s.id] = s.options.slice(0, s.count).map(o => o.name);
    const after = { ...c, ...applyLevelUp(ctx, picks) } as Character;
    for (const s of ['Misty Step', 'Shocking Grasp', 'Sleep']) {
      assert.ok(after.spells?.includes(s), s);
      assert.strictEqual(after.spellSources?.[s], LAND, s);
    }
    assert.ok(isAlwaysPrepared(after, 'Misty Step', n => findSpell(n)), 'a level-2 circle spell is always prepared');
    assert.ok(!after.spells?.includes('Blur'), 'not another land\'s');
  });

  check('Circle Spells: a Long Rest offers the land again; Polar swaps Fog Cloud, Hold Person, Ray of Frost in for the Temperate three', async () => {
    const c = druid2({ level: 3, classes: [{ class: 'Druid', level: 3, subclass: LAND }], featureChoices: { Land: ['Temperate'] },
      spells: ['Guidance', 'Misty Step', 'Shocking Grasp', 'Sleep'], spellSources: { Guidance: 'Druid', 'Misty Step': LAND, 'Shocking Grasp': LAND, Sleep: LAND } });
    const features = restChoiceFeatures(c, 'long', ALL_SPELLS);
    assert.ok(features.some(f => f.key === 'Land'), JSON.stringify(features.map(f => f.key)));
    const patch = applyRestChoices(c, features, { Land: ['Polar'] }, ALL_SPELLS);
    for (const s of ['Fog Cloud', 'Hold Person', 'Ray of Frost']) assert.ok(patch.spells?.includes(s), `${s} in`);
    for (const s of ['Misty Step', 'Shocking Grasp', 'Sleep']) assert.ok(!patch.spells?.includes(s), `${s} out`);
    assert.ok(patch.spells?.includes('Guidance'), 'her own spells stay');
  });

  check('Circle Spells: Hold Person (a level-2 circle spell) casts on a level-2 slot at Druid 3', async () => {
    await asDruid(3, LAND, { spells: ['Hold Person'], spellSources: { 'Hold Person': LAND }, featureChoices: { Land: ['Polar'] } });
    const f = onMyTurn();
    blocked.length = 0;
    await withDice(0, () => castAt('Hold Person', ['z1'], 2));
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], `cast: ${blocked.at(-1) ?? ''}`);
    f.teardown();
  });

  // ── Land's Aid ──
  check('Land\'s Aid: enemies in the sphere fail Con and take 2d6 Necrotic; the hurt ally in it regains 2d6; a Wild Shape use and the action', async () => {
    await asDruid(3);
    const f = onMyTurn();
    f.bex!.currentHp = 10;
    dungeon.positions!.Bex = { gx: 5, gy: 6 };
    const c = await char();
    await withDice(0.5, () => landsAid(c, ['z1', 'z2', BEX], { gx: 6, gy: 5 }));
    assert.strictEqual(hpOf(f, 'z1'), 100 - 8, 'z1: 2d6 at 4s, failed save');
    assert.strictEqual(hpOf(f, 'z2'), 100 - 8);
    assert.strictEqual(hpOf(f, 'z3'), 100, 'outside the sphere');
    assert.strictEqual(f.bex!.currentHp, 10 + 8, 'Bex healed 2d6, not harmed');
    assert.strictEqual((await char()).resourceUses?.['wildShape'], 1, 'one Wild Shape use of two');
    assert.strictEqual(f.aria.actionsRemaining, 0, 'a Magic action');
    f.teardown();
  });

  check('Land\'s Aid: half on a made save; an unhurt ally takes no heal and no harm; 3d6 at Druid 10, 4d6 at 14', async () => {
    await asDruid(3);
    const f = onMyTurn();
    dungeon.positions!.Bex = { gx: 5, gy: 6 };
    const c = await char();
    await withDice(0.99, () => landsAid(c, ['z1', BEX], { gx: 6, gy: 5 })); // the zombie saves (20); 2d6 at 6s = 12 → 6
    assert.strictEqual(hpOf(f, 'z1'), 100 - 6);
    assert.strictEqual(f.bex!.currentHp, 40, 'full HP: nothing to heal, and not damaged');
    f.teardown();
    const at = (level: number) => FEATURE_SPELLS["Land's Aid"]!.build({ ...c, level, classes: [{ class: 'Druid', level, subclass: LAND }] })!.combat!.areaHeal;
    assert.deepStrictEqual([3, 9, 10, 13, 14, 20].map(at), ['2d6', '2d6', '3d6', '3d6', '4d6', '4d6']);
  });

  check('Land\'s Aid: refused with no Wild Shape uses; not on the hotbar of a Druid 3 of no circle', async () => {
    await asDruid(3, LAND, { resourceUses: { wildShape: 0 } });
    const f = onMyTurn();
    blocked.length = 0;
    await landsAid(await char(), ['z1'], { gx: 6, gy: 5 });
    assert.strictEqual(hpOf(f, 'z1'), 100);
    assert.match(blocked.at(-1) ?? '', /Wild Shape/);
    f.teardown();
    await asDruid(3, '');
    assert.ok(!ownedFeatureSpells(await char()).some(s => s.name === "Land's Aid"));
    await asDruid(3);
    assert.ok(ownedFeatureSpells(await char()).some(s => s.name === "Land's Aid"));
  });
});
