// Cleric level 3 — Life Domain: Disciple of Life (slot heals +2 + slot level), Life Domain Spells (always prepared;
// Aid and Lesser Restoration castable at level 2), Preserve Life (Channel Divinity heal pool), on the fixture's server.
//   LLM_STUB=1 npx vitest run src/combat/classes/cleric3.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import { applyCondition } from '@/combat/runtime/statusEffects.ts';
import type { Character, Spell } from 'shared';
import { ALL_SOURCES, FEATURE_SPELLS, applyLevelUp, isAlwaysPrepared, levelGains, levelUpSections, ownedFeatureSpells, preparedLimit } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { ALL_SPELLS, findSpell } from '@/routes/spells.ts';
import { healPoolShares } from '@/combat/runtime/healRiders.ts';
import { SLUG, aria, bootFixture, castAt, check, fight, idOf, shutdownFixture, sleep, slotsUsed, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const BEX = idOf('Bex');
const LIFE = 'Life Domain';
const LIFE_SPELLS = ['Aid', 'Bless', 'Cure Wounds', 'Lesser Restoration'];
const asCleric = (level: number, subclass: string = LIFE, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, spells: ['Cure Wounds', 'Healing Word', 'Aid', 'Bless', 'Lesser Restoration'], class: 'Cleric', level, classes: [{ class: 'Cleric', level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: level >= 5 ? 3 : 2,
  stats: { ...c.stats, wis: 10 }, resourceUses: {}, conditions: [], spellSlotsUsed: [], currentHp: 40, ...extra,
}));
const char = async () => (await getCharacter(SLUG, ARIA))!;
const blocked: string[] = [];
/** A fight with Bex, on Aria's turn. */
function onMyTurn() {
  const f = fight({ z1: { gx: 8, gy: 5 } }, true);
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const preserveLife = async (c: Character, targetIds: string[]) => {
  const spell: Spell = FEATURE_SPELLS['Preserve Life']!.build(c)!;
  aria.emit('combat:spell:cast', { casterId: ARIA, casterName: 'Aria', spell, slotLevel: 0, targetIds });
  await sleep(1500 + 500 * targetIds.length);
};

describe('Cleric 3', () => {
  beforeAll(async () => {
    await bootFixture('cleric3');
    aria.on('combat:attack:blocked', ({ reason }: { reason: string }) => blocked.push(reason));
  });
  afterAll(shutdownFixture);

  // ── Life Domain Spells ──
  check('Life Domain Spells: Aid, Bless, Cure Wounds and Lesser Restoration at 3, always prepared, not counted against the prepared total', async () => {
    assert.deepStrictEqual(levelGains('Cleric', 3, LIFE).spells.map(s => s.name).sort(), LIFE_SPELLS);
    const c2 = { id: 'c', name: 'Vel', class: 'Cleric', level: 2, classes: [{ class: 'Cleric', level: 2 }], background: 'Acolyte', stats: { str: 10, dex: 10, con: 12, int: 10, wis: 16, cha: 10 },
      skillProficiencies: [], proficiencyBonus: 2, spells: ['Guidance', 'Healing Word'], spellSources: { Guidance: 'Cleric', 'Healing Word': 'Cleric' } } as unknown as Character;
    const ctx = { character: c2, classes: c2.classes!, className: 'Cleric', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES };
    const picks: Record<string, string[]> = { subclass: [LIFE] };
    for (const s of levelUpSections(ctx, picks)) if (!picks[s.id]) picks[s.id] = s.options.filter(o => !LIFE_SPELLS.includes(o.name)).slice(0, s.count).map(o => o.name);
    const after = { ...c2, ...applyLevelUp(ctx, picks) } as Character;
    const lookup = (n: string) => findSpell(n);
    for (const s of LIFE_SPELLS) {
      assert.ok(after.spells?.includes(s), `${s} granted`);
      assert.strictEqual(after.spellSources?.[s], LIFE, s);
      assert.ok(isAlwaysPrepared(after, s, lookup), `${s} always prepared`);
    }
    assert.strictEqual(preparedLimit(after, 'Cleric'), 6, 'Cleric 3 prepares 6, the domain spells on top');
    assert.ok(!levelGains('Cleric', 3, undefined).spells.length, 'no domain, no spells');
  });

  check('Life Domain Spells: Aid and Lesser Restoration cast with a level-2 slot at Cleric 3', async () => {
    await asCleric(3, LIFE, { spells: [...LIFE_SPELLS], spellSources: Object.fromEntries(LIFE_SPELLS.map(s => [s, LIFE])) });
    const f = onMyTurn();
    blocked.length = 0;
    await castAt('Aid', [ARIA, BEX], 2);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0], `Aid on a level-2 slot: ${blocked.at(-1) ?? ''}`);
    f.aria.refillResources();
    await applyCondition(SLUG, BEX, 'Poisoned', BEX); // something to cure: a cast with nothing to end is refused (runtime/cure.ts)
    await castAt('Lesser Restoration', [BEX], 2);
    assert.deepStrictEqual(await slotsUsed(), [0, 2, 0], `Lesser Restoration too: ${blocked.at(-1) ?? ''}`);
    f.teardown();
  });

  // ── Disciple of Life ──
  check('Disciple of Life: Cure Wounds on a level-1 slot heals 2 + 1 more; on a level-2 slot 2 + 2 more', async () => {
    await asCleric(3);
    let f = onMyTurn();
    f.bex!.currentHp = 5;
    await withDice(0.5, () => castAt('Cure Wounds', [BEX], 1)); // 2d8 at 5s = 10, Wis +0
    assert.strictEqual(f.bex!.currentHp, 5 + 10 + 3);
    f.teardown();
    await asCleric(3);
    f = onMyTurn();
    f.bex!.currentHp = 5;
    await withDice(0.5, () => castAt('Cure Wounds', [BEX], 2)); // 4d8 at 5s = 20
    assert.strictEqual(f.bex!.currentHp, 5 + 20 + 4);
    f.teardown();
  });

  check('Disciple of Life: healing herself counts too (Healing Word on Aria)', async () => {
    await asCleric(3, LIFE, { spells: ['Healing Word', 'Cure Wounds'] });
    const f = onMyTurn();
    f.aria.currentHp = 5;
    await withDice(0.5, () => castAt('Healing Word', [ARIA], 1)); // 2d4 at 3s = 6
    assert.strictEqual(f.aria.currentHp, 5 + 6 + 3, `self-heal counts too: ${blocked.at(-1)}`);
    f.teardown();
  });

  check('Disciple of Life: not for a Cleric 3 of no domain, not at Cleric 2, not for a slotless heal (Divine Spark)', async () => {
    for (const [level, sub] of [[3, ''], [2, LIFE]] as const) {
      await asCleric(level, sub);
      const f = onMyTurn();
      f.bex!.currentHp = 5;
      await withDice(0.5, () => castAt('Cure Wounds', [BEX], 1));
      assert.strictEqual(f.bex!.currentHp, 15, `${level} ${sub || 'no domain'}`);
      f.teardown();
    }
    await asCleric(3);
    const f = onMyTurn();
    f.bex!.currentHp = 5;
    const spark = FEATURE_SPELLS['Divine Spark: Heal']!.build(await char())!;
    await withDice(0.5, async () => { aria.emit('combat:spell:cast', { casterId: ARIA, casterName: 'Aria', spell: spark, slotLevel: 0, targetIds: [BEX] }); await sleep(1500); });
    assert.strictEqual(f.bex!.currentHp, 5 + 5, '1d8 at 5, no Disciple');
    f.teardown();
  });

  // ── Preserve Life ──
  check('Preserve Life: 15 HP at Cleric 3 divided among Bloodied picks, each to at most half its max; a Magic action and a Channel Divinity', async () => {
    await asCleric(3);
    const f = onMyTurn();
    f.aria.currentHp = 10; f.bex!.currentHp = 15; // both at or under 20 of 40
    await preserveLife(await char(), [ARIA, BEX]);
    assert.strictEqual(f.aria.currentHp, 20, 'up to half: 10 of the 15');
    assert.strictEqual(f.bex!.currentHp, 20, 'the last 5');
    assert.strictEqual((await char()).resourceUses?.['channelDivinityCleric'], 1, 'one Channel Divinity of two');
    assert.strictEqual(f.aria.actionsRemaining, 0);
    assert.deepStrictEqual(await slotsUsed(), [0, 0, 0], 'no slot');
    f.teardown();
  });

  check('Preserve Life: a creature above half its max takes nothing; leftover HP is not carried; Cleric 5 pools 25', async () => {
    await asCleric(3);
    const f = onMyTurn();
    f.aria.currentHp = 30; f.bex!.currentHp = 18;
    await preserveLife(await char(), [ARIA, BEX]);
    assert.strictEqual(f.aria.currentHp, 30, 'not Bloodied');
    assert.strictEqual(f.bex!.currentHp, 20, 'to half, the rest is lost');
    f.teardown();
    assert.strictEqual(FEATURE_SPELLS['Preserve Life']!.build({ ...(await char()), level: 5, classes: [{ class: 'Cleric', level: 5, subclass: LIFE }] })!.combat!.healPool, 25);
  });

  check('Preserve Life: only a Life Domain cleric has it (feature-keyed); it shows on the hotbar', async () => {
    await asCleric(3);
    assert.ok(ownedFeatureSpells(await char()).some(s => s.name === 'Preserve Life'));
    await asCleric(3, '');
    assert.ok(!ownedFeatureSpells(await char()).some(s => s.name === 'Preserve Life'));
    const f = onMyTurn();
    f.bex!.currentHp = 5;
    blocked.length = 0;
    await preserveLife({ ...(await char()), classes: [{ class: 'Cleric', level: 3, subclass: LIFE }] }, [BEX]);
    assert.strictEqual(f.bex!.currentHp, 5, `refused without the domain: ${blocked.at(-1)}`);
    f.teardown();
  });

  check('healPoolShares: pick order, caps, no double share for a repeated pick', async () => {
    const t = (id: string, currentHp: number, maxHp = 40) => ({ id, currentHp, maxHp });
    assert.deepStrictEqual([...healPoolShares(15, [t('a', 0), t('b', 0)])], [['a', 15]]);
    assert.deepStrictEqual([...healPoolShares(30, [t('a', 0), t('b', 19), t('c', 21)])], [['a', 20], ['b', 1]]);
    assert.deepStrictEqual([...healPoolShares(30, [t('a', 10), t('a', 10)])], [['a', 10]]);
    assert.deepStrictEqual([...healPoolShares(10, [t('a', 3, 7)])], [['a', 0]].filter(() => false), 'cap 3 of 7: already there');
  });
});
