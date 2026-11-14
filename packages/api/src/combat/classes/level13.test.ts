// Level 13, every class (2024 PHB / SRD 5.2.1): Improved Brutal Strike, Studied Attacks, Deflect Energy, Relentless Hunter,
// Use Magic Device, Mystic Arcanum (7th), and 7th-level spellcasting.
//   LLM_STUB=1 npx vitest run src/combat/classes/level13.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { attunementLimit, levelGains, scrollReadBlocker, spellSlotTable } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { Round } from '@/domain/encounter.ts';
import { bladeWardPenalty } from '@/combat/runtime/damage.ts';
import { rollSavingThrow } from '@/combat/runtime/rolls.ts';
import { checkConcentration } from '@/combat/runtime/concentration.ts';
import { spendCharges } from '@/combat/runtime/magicItems.ts';
import { registerReactionOffers } from '@/combat/runtime/lifecycle.ts';
import { SLUG, bootFixture, castAt, character, check, concentrationOf, creatureAttack, fight, hasHookOf, idOf, plainSwing, replyToOffers, shutdownFixture, sleep, spellOf, sword, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
type Sub = { subclass?: string };
const as = (cls: string, level: number, extra: Partial<Character> & Sub = {}) => updateCharacter(SLUG, ARIA, c => {
  const { subclass, ...rest } = extra;
  return {
    ...c, class: cls, level, classes: [{ class: cls, level, ...(subclass ? { subclass } : {}) }], proficiencyBonus: 5,
    stats: { str: 16, dex: 16, con: 10, int: 10, wis: 16, cha: 16 }, conditions: [], currentHp: 40, maxHp: 40, tempHp: 0, death: undefined, deathState: undefined,
    resourceUses: {}, spellSlotsUsed: [], spells: character('Aria').spells, invocations: [], feats: [], featureChoices: {}, spellSources: {},
    inventory: [sword] as never, equipment: { mainHand: 'longsword' },
    ...rest,
  } as Character;
});
const sheet = async () => (await getCharacter(SLUG, ARIA))!;
function myTurn() {
  const f = fight({ z1: { gx: 3, gy: 5 } }, true); // Bex stands by: a drop to 0 alone would be a wipe
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
  return f;
}
const reckless = async (blow: string | null) => {
  const f = myTurn();
  f.aria.activeEffects.push('Reckless');
  const r = replyToOffers(blow);
  await withDice(0.5, () => plainSwing('z1'));
  r.stop();
  return { f, names: r.offers.flatMap(o => o.options.map(x => x.spellName)) };
};

describe('Level 13', () => {
  beforeAll(async () => { await bootFixture('level13'); });
  afterAll(shutdownFixture);

  // ── Barbarian: Improved Brutal Strike ──
  check('Improved Brutal Strike: Barbarian 13 adds Staggering and Sundering Blow; Barbarian 12 has the two', async () => {
    await as('Barbarian', 13);
    let { f, names } = await reckless(null);
    assert.deepStrictEqual(names.sort(), ['Forceful Blow', 'Hamstring Blow', 'Staggering Blow', 'Sundering Blow']);
    f.teardown();
    await as('Barbarian', 12);
    ({ f, names } = await reckless(null));
    assert.deepStrictEqual(names.sort(), ['Forceful Blow', 'Hamstring Blow']);
    f.teardown();
  });

  check('Staggering Blow: Disadvantage on z1\'s next save (only that one) and no Opportunity Attacks', async () => {
    await as('Barbarian', 13);
    const { f } = await reckless('Staggering Blow');
    assert.ok(hasHookOf('z1', 'opportunityAttackLock'), 'no Opportunity Attacks');
    const modes = async () => (await withDice(0.5, () => rollSavingThrow(SLUG, 'z1', 'wis', 10))).breakdown?.modeSources.map(s => s.label) ?? [];
    assert.ok((await modes()).includes('Staggering Blow'), 'its next save');
    assert.ok(!(await modes()).includes('Staggering Blow'), 'used up');
    f.teardown();
  });

  check('Sundering Blow: the next attack by someone else against z1 gets +5 (once); not the barbarian\'s own', async () => {
    await as('Barbarian', 13);
    const { f } = await reckless('Sundering Blow');
    assert.deepStrictEqual(bladeWardPenalty(SLUG, 'z1', ARIA), [], 'the barbarian herself');
    assert.deepStrictEqual(bladeWardPenalty(SLUG, 'z1', idOf('Bex')).map(l => l.value), [5], 'another creature');
    assert.deepStrictEqual(bladeWardPenalty(SLUG, 'z1', idOf('Bex')), [], 'only the next attack');
    f.teardown();
  });

  // ── Fighter: Studied Attacks ──
  check('Studied Attacks: a Fighter 13 who misses z1 has Advantage on her next attack against it; Fighter 12 doesn\'t', async () => {
    for (const [level, adv] of [[13, true], [12, false]] as const) {
      await as('Fighter', level);
      const f = myTurn();
      await withDice(0, () => plainSwing('z1')); // a natural 1: a miss
      const next = await withDice(0.5, () => plainSwing('z1'));
      assert.strictEqual(next.breakdown.modeSources.some(s => s.label.startsWith('Studied Attacks')), adv, `Fighter ${level}`);
      f.teardown();
    }
  });

  // ── Monk: Deflect Energy ──
  check('Deflect Energy: a Monk 13 can Deflect a Fire hit; a Monk 12 can\'t', async () => {
    for (const [level, offered] of [[13, true], [12, false]] as const) {
      await as('Monk', level, { inventory: [] as never, equipment: {} });
      const f = myTurn();
      registerReactionOffers(SLUG, await sheet());
      const r = replyToOffers(null);
      await withDice(0.5, () => creatureAttack(f, 'z1', { name: 'Fire Lash', bonus: 20, damage: '10', damageType: 'Fire' }));
      r.stop();
      assert.strictEqual(r.offers.some(o => o.options.some(x => x.kind === 'deflect')), offered, `Monk ${level}`);
      f.teardown();
    }
  });

  // ── Ranger (Hunter): Relentless Hunter ──
  check('Relentless Hunter: damage can\'t break a Hunter 13\'s Concentration on Hunter\'s Mark; a Hunter 12\'s breaks on a failed save', async () => {
    for (const [level, kept] of [[13, true], [12, false]] as const) {
      await as('Ranger', level, { subclass: 'Hunter' });
      const f = myTurn();
      await castAt("Hunter's Mark", ['z1'], 1);
      await withDice(0.05, () => checkConcentration(SLUG, ARIA, 30));
      await sleep(100);
      assert.strictEqual(!!(await concentrationOf()), kept, `Hunter ${level}`);
      f.teardown();
    }
  });

  // ── Rogue (Thief): Use Magic Device ──
  check('Use Magic Device: a Thief 13 reads any Spell Scroll, attunes four items, and on a d6 of 6 keeps an item\'s charges; a Rogue 13 of no subclass doesn\'t', async () => {
    const thief = { class: 'Rogue', level: 13, classes: [{ class: 'Rogue', level: 13, subclass: 'Thief' }], proficiencyBonus: 5 } as Character;
    const plain = { class: 'Rogue', level: 13, classes: [{ class: 'Rogue', level: 13 }], proficiencyBonus: 5 } as Character;
    const wizardOnly = spellOf('Magic Missile');
    assert.strictEqual(scrollReadBlocker(thief, wizardOnly, false), null);
    assert.ok(scrollReadBlocker(plain, wizardOnly, false), 'not a Thief');
    assert.strictEqual(attunementLimit(thief, 'raw'), 4);
    assert.strictEqual(attunementLimit(plain, 'raw'), 3);
    const wand = { id: 'wand', name: 'Wand of Sparks', type: 'wondrous', quantity: 1, design: { charges: { max: 3 } }, charges: 3 };
    for (const [subclass, roll, left] of [['Thief', 0.99, 3], ['Thief', 0.5, 2], [undefined, 0.99, 2]] as const) {
      await as('Rogue', 13, { ...(subclass ? { subclass } : {}), inventory: [wand] as never });
      await withDice(roll, () => spendCharges(SLUG, ARIA, 'wand', 1));
      assert.strictEqual((await sheet()).inventory?.find(i => i.id === 'wand')?.charges, left, `${subclass ?? 'no subclass'}, roll ${roll}`);
    }
  });

  // ── The rest at 13 ──
  check('Mystic Arcanum (7th) at Warlock 13; a 7th-level slot at Wizard 13; Devotion 13 grants Freedom of Movement and Guardian of Faith', async () => {
    assert.ok(levelGains('Warlock', 13).choices.some(c => c.kind === 'spell' && c.spellLevel === 7));
    assert.strictEqual(spellSlotTable({ class: 'Wizard', level: 13, classes: [{ class: 'Wizard', level: 13 }] } as Character).slots[6], 1);
    assert.deepStrictEqual(levelGains('Paladin', 13, 'Oath of Devotion').spells.map(s => s.name), ['Freedom of Movement', 'Guardian of Faith']);
  });
});
