// Paladin level 2 — Paladin's Smite (a free Divine Smite per Long Rest), Fighting Style (Defense, Archery, Great
// Weapon Fighting, Dueling) or Blessed Warrior (Cleric cantrips cast with Charisma), on the spell fixture's real server.
//   LLM_STUB=1 npx vitest run src/combat/classes/paladin2.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { ChainMail, Shield, applyResourceRestRegain, calcACBreakdown, levelUpSections, applyLevelUp, spellcastingAbilityFor, ALL_SOURCES } from 'shared';
import { getCharacter, updateCharacter } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { spellSaveDc } from '@/combat/stateEngine/hooks/DcModifierHook.ts';
import { Round } from '@/domain/encounter.ts';
import { ALL_SPELLS } from '@/routes/spells.ts';
import { swings, SLUG, aria, bootFixture, bow, check, fight, hpOf, idOf, plainSwing, shutdownFixture, sleep, smiteSwing, sword, withDice } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const chain = new ChainMail({ id: 'chain' });
const greatsword = { ...sword, id: 'greatsword', name: 'Greatsword', damage: '2d6', twoHanded: true, properties: ['martial', 'heavy', 'two-handed'] };
const arrows = { id: 'arrows', name: 'Arrows', type: 'ammunition', quantity: 20, usableBySlug: 'arrow' };
const asPaladin = (level: number, extra: Partial<Character> = {}) => updateCharacter(SLUG, ARIA, c => ({
  ...c, class: 'Paladin', level, classes: [{ class: 'Paladin', level }], proficiencyBonus: 2,
  stats: { str: 16, dex: 14, con: 14, int: 8, wis: 10, cha: 16 }, resourceUses: {}, spellSlotsUsed: [], conditions: [], exhaustion: 0,
  spells: ['Divine Smite', 'Sacred Flame'], spellSources: { 'Divine Smite': "Paladin's Smite", 'Sacred Flame': 'Blessed Warrior' },
  fightingStyle: undefined, inventory: [sword, greatsword, bow, arrows, chain] as never, equipment: { mainHand: 'longsword' }, ...extra,
} as Character));
const char = async () => (await getCharacter(SLUG, ARIA))!;
function onMyTurn(f: ReturnType<typeof fight>) {
  const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
}

describe('Paladin 2', () => {
  beforeAll(async () => { await bootFixture('paladin2'); });
  afterAll(shutdownFixture);

  check('Paladin\'s Smite: the first Divine Smite after a Long Rest costs no slot; the next one does; the Long Rest gives it back', async () => {
    await asPaladin(2);
    const f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    await withDice(0.99, () => smiteSwing('Divine Smite', 'z1', 1));
    assert.ok(hpOf(f, 'z1') < 100, 'it hit');
    assert.deepStrictEqual((await char()).spellSlotsUsed ?? [], [], 'no slot');
    assert.strictEqual((await char()).resourceUses?.['paladinsSmite'], 0, 'the free use spent');
    f.aria.refillResources();
    await withDice(0.99, () => smiteSwing('Divine Smite', 'z1', 1));
    assert.strictEqual((await char()).spellSlotsUsed?.[0], 1, 'then a slot');
    assert.strictEqual(applyResourceRestRegain(await char(), 'long').paladinsSmite, 1);
    assert.strictEqual(applyResourceRestRegain(await char(), 'short').paladinsSmite, 0, 'not on a Short Rest');
    f.teardown();
  });

  check('Fighting Style: Defense is +1 AC in armor, nothing without', async () => {
    await asPaladin(2, { fightingStyle: 'Defense', equipment: { mainHand: 'longsword', body: 'chain' } });
    assert.strictEqual(calcACBreakdown(await char()).total, 17, 'Chain Mail 16 + 1');
    await asPaladin(2, { fightingStyle: 'Defense' });
    assert.strictEqual(calcACBreakdown(await char()).total, 12, 'unarmored: 10 + Dex 2, no bonus');
  });

  check('Fighting Style: Archery is +2 to hit with a ranged weapon only', async () => {
    await asPaladin(2, { fightingStyle: 'Archery' });
    const f = fight({ z1: { gx: 8, gy: 5 } }); onMyTurn(f);
    const shot = await withDice(0.5, () => plainSwing('z1', bow));
    assert.ok(shot.breakdown.modifiers.some(m => m.label === 'Archery' && m.value === 2), JSON.stringify(shot.breakdown.modifiers));
    f.aria.refillResources();
    f.teardown();
    const g = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(g);
    const cut = await withDice(0.5, () => plainSwing('z1'));
    assert.ok(!cut.breakdown.modifiers.some(m => m.label === 'Archery'), 'not in melee');
    g.teardown();
  });

  check('Fighting Style: Great Weapon Fighting counts a 1 or 2 on a damage die as a 3 (2024), two-handed only', async () => {
    await asPaladin(2, { fightingStyle: 'Great Weapon Fighting' });
    let f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    // A 19 to hit (not a crit), then every damage die a 1.
    const seq = [0.9];
    const real = Math.random; let i = 0; Math.random = () => seq[i++] ?? 0;
    try { await plainSwing('z1', greatsword); } finally { Math.random = real; }
    assert.strictEqual((swings.at(-1) as never as { damageRoll: number }).damageRoll, 3 + 3, 'two 1s on 2d6 count as 3s');
    f.teardown();
    await asPaladin(2, { fightingStyle: 'Great Weapon Fighting', inventory: [sword, new Shield({ id: 'buckler' })] as never, equipment: { mainHand: 'longsword', offHand: 'buckler' } });
    f = fight({ z1: { gx: 3, gy: 5 } }); onMyTurn(f);
    i = 0; Math.random = () => seq[i++] ?? 0;
    try { await plainSwing('z1'); } finally { Math.random = real; }
    assert.strictEqual((swings.at(-1) as never as { damageRoll: number }).damageRoll, 1, 'a versatile longsword with a shield: one hand, no GWF');
    f.teardown();
  });

  check('Blessed Warrior: the level-up offers Cleric cantrips, and they cast with Charisma (DC 13 here), not Wisdom', async () => {
    await asPaladin(1, { spells: [], spellSources: {} });
    const c = await char();
    const ctx = { character: c, classes: c.classes!, className: 'Paladin', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES };
    const fs = levelUpSections(ctx, {}).find(s => s.id.startsWith('fs:'))!;
    assert.ok(fs.options.some(o => o.name === 'Blessed Warrior'), 'an option of the Fighting Style pick');
    const picked = levelUpSections(ctx, { [fs.id]: ['Blessed Warrior'] }).find(s => s.title === 'Blessed Warrior Cantrips')!;
    assert.ok(picked.options.some(o => o.name === 'Sacred Flame') && !picked.options.some(o => o.name === 'Fire Bolt'), 'Cleric cantrips only');
    const patch = applyLevelUp(ctx, { [fs.id]: ['Blessed Warrior'], [picked.id]: ['Sacred Flame', 'Guidance'] });
    assert.strictEqual(patch.spellSources?.['Sacred Flame'], 'Blessed Warrior');
    const after = { ...c, ...patch } as Character;
    assert.strictEqual(spellcastingAbilityFor(after, 'Sacred Flame'), 'cha');
    assert.strictEqual(spellSaveDc(getStateEngine(SLUG), after, 'Sacred Flame'), 8 + 2 + 3);
  });
});
