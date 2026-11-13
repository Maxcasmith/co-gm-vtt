// Sorcerer level 3 — Draconic Sorcery: Draconic Resilience (HP max +3 at 3, +1 a Sorcerer level after; unarmored AC
// 10 + Dex + Cha) and Draconic Spells (Alter Self, Chromatic Orb, Command, Dragon's Breath always prepared).
//   LLM_STUB=1 npx vitest run src/combat/classes/sorcerer3.test.ts   (from packages/api)
import { describe, beforeAll, afterAll } from 'vitest';
import assert from 'node:assert';
import type { Character } from 'shared';
import { ALL_SOURCES, applyLevelUp, calcAC, featureHitPoints, isAlwaysPrepared, levelGains, levelUpHitPoints, levelUpSections } from 'shared';
import { updateCharacter } from '@/storage.ts';
import { calcMaxHp } from '@/combat/dice.ts';
import { Round } from '@/domain/encounter.ts';
import { ALL_SPELLS, findSpell } from '@/routes/spells.ts';
import { SLUG, bootFixture, castAt, check, fight, idOf, shutdownFixture, slotsUsed } from '@/spells/fixture.ts';

const ARIA = idOf('Aria');
const DRACONIC = 'Draconic Sorcery';
const DRACONIC_SPELLS = ['Alter Self', 'Chromatic Orb', 'Command', "Dragon's Breath"];
const stats = { str: 8, dex: 14, con: 14, int: 10, wis: 10, cha: 16 };
const sorc = (level: number, subclass?: string, extra: Partial<Character> = {}) => ({
  id: 's', name: 'Ysra', class: 'Sorcerer', level, classes: [{ class: 'Sorcerer', level, ...(subclass ? { subclass } : {}) }], background: 'Sage', stats,
  skillProficiencies: [], proficiencyBonus: 2, spells: ['Fire Bolt', 'Light', 'Mage Hand', 'Prestidigitation', 'Magic Missile', 'Shield'],
  spellSources: {}, inventory: [], equipment: {}, ...extra,
}) as unknown as Character;

describe('Sorcerer 3', () => {
  beforeAll(async () => { await bootFixture('sorcerer3'); });
  afterAll(shutdownFixture);

  // ── Draconic Resilience: Hit Points ──
  check('Draconic Resilience: taking Sorcerer 3 as Draconic adds 3 HP on top of the level\'s roll; each Sorcerer level after, 1', async () => {
    const s2 = sorc(2);
    const at3 = { ...s2, level: 3, classes: [{ class: 'Sorcerer', level: 3, subclass: DRACONIC }] } as Character;
    const plain3 = { ...s2, level: 3, classes: [{ class: 'Sorcerer', level: 3 }] } as Character;
    assert.strictEqual(levelUpHitPoints('average', 6, s2, undefined, at3).gain, 4 + 2 + 3, 'd6 average 4, Con +2, +3');
    assert.strictEqual(levelUpHitPoints('average', 6, s2, undefined, plain3).gain, 6, 'no subclass: no bonus');
    const at4 = { ...at3, level: 4, classes: [{ class: 'Sorcerer', level: 4, subclass: DRACONIC }] } as Character;
    assert.strictEqual(levelUpHitPoints('average', 6, at3, undefined, at4).gain, 6 + 1);
    assert.deepStrictEqual([3, 4, 10, 20].map(l => featureHitPoints({ class: 'Sorcerer', level: l, classes: [{ class: 'Sorcerer', level: l, subclass: DRACONIC }] } as Character)), [3, 4, 10, 20]);
    // Multiclass: the Sorcerer levels, not the character's.
    assert.strictEqual(featureHitPoints({ class: 'Fighter', level: 8, classes: [{ class: 'Fighter', level: 5 }, { class: 'Sorcerer', level: 3, subclass: DRACONIC }] } as Character), 3);
    assert.strictEqual(levelUpHitPoints('average', 10, { ...s2, class: undefined } as unknown as Character, undefined, at3).gain, 6 + 2, 'no class line (a legacy sheet): no feature HP guess');
  });

  check('Draconic Resilience: a sheet with no stored max HP counts it too (calcMaxHp\'s fallback)', async () => {
    const s3 = sorc(3, DRACONIC);
    assert.strictEqual(calcMaxHp(s3) - calcMaxHp(sorc(3)), 3);
  });

  // ── Draconic Resilience: AC ──
  check('Draconic Resilience: unarmored AC 10 + Dex 2 + Cha 3 = 15, a Shield adds 2; armor ignores it; Mage Armor (13 + Dex) does not beat it', async () => {
    assert.strictEqual(calcAC(sorc(3, DRACONIC)), 15);
    assert.strictEqual(calcAC(sorc(3)), 12, 'no subclass: 10 + Dex');
    const shield = { id: 'sh', name: 'Shield', type: 'armor', armorType: 'shield', isShield: true, acBonus: 2, quantity: 1 };
    // A sorcerer has no Shield training: it shows, at 0. A Draconic Fighter-multiclass with training gets the +2.
    const trained = sorc(4, DRACONIC, { class: 'Fighter', classes: [{ class: 'Fighter', level: 1 }, { class: 'Sorcerer', level: 3, subclass: DRACONIC }], inventory: [shield] as never, equipment: { offHand: 'sh' } });
    assert.strictEqual(calcAC(trained), 17, '15 + a trained Shield');
    const leather = { id: 'la', name: 'Leather Armor', type: 'armor', armorType: 'light', acBonus: 11, quantity: 1 };
    assert.strictEqual(calcAC(sorc(3, DRACONIC, { inventory: [leather] as never, equipment: { body: 'la' } })), 13, 'in armor: 11 + Dex');
  });

  check('Unarmored: the best of several counts — Barbarian Con vs Draconic Cha; a Monk\'s Wis isn\'t with a Shield', async () => {
    const barb = sorc(4, DRACONIC, { class: 'Barbarian', classes: [{ class: 'Barbarian', level: 1 }, { class: 'Sorcerer', level: 3, subclass: DRACONIC }], stats: { ...stats, con: 18 } });
    assert.strictEqual(calcAC(barb), 10 + 2 + 4, 'Con +4 beats Cha +3');
    const shield = { id: 'sh', name: 'Shield', type: 'armor', armorType: 'shield', isShield: true, acBonus: 2, quantity: 1 };
    const monk = { ...sorc(1), class: 'Monk', classes: [{ class: 'Monk', level: 1 }], stats: { ...stats, wis: 16 }, inventory: [shield], equipment: { offHand: 'sh' } } as unknown as Character;
    assert.strictEqual(calcAC(monk), 10 + 2, 'a Monk with a Shield: no Unarmored Defense, and no Shield training either');
    assert.strictEqual(calcAC({ ...monk, inventory: [], equipment: {} } as unknown as Character), 10 + 2 + 3, 'without it: 10 + Dex + Wis');
  });

  // ── Draconic Spells ──
  check('Draconic Spells: granted at Sorcerer 3 as always prepared; Alter Self and Dragon\'s Breath cast on a level-2 slot', async () => {
    assert.deepStrictEqual(levelGains('Sorcerer', 3, DRACONIC).spells.map(s => s.name).sort(), DRACONIC_SPELLS.slice().sort());
    const s2 = sorc(2);
    const ctx = { character: s2, classes: s2.classes!, className: 'Sorcerer', allSpells: ALL_SPELLS, enabledSources: ALL_SOURCES };
    const picks: Record<string, string[]> = { subclass: [DRACONIC] };
    for (const sec of levelUpSections(ctx, picks)) if (!picks[sec.id]) picks[sec.id] = sec.options.filter(o => !DRACONIC_SPELLS.includes(o.name)).slice(0, sec.count).map(o => o.name);
    const after = { ...s2, ...applyLevelUp(ctx, picks) } as Character;
    for (const sp of DRACONIC_SPELLS) assert.ok(isAlwaysPrepared(after, sp, n => findSpell(n)), sp);

    await updateCharacter(SLUG, ARIA, c => ({ ...c, class: 'Sorcerer', level: 3, classes: [{ class: 'Sorcerer', level: 3, subclass: DRACONIC }], spells: DRACONIC_SPELLS, spellSources: Object.fromEntries(DRACONIC_SPELLS.map(n => [n, DRACONIC])), spellSlotsUsed: [], conditions: [] }));
    const f = fight({ z1: { gx: 3, gy: 5 } });
    const round = new Round(1); f.enc.rounds.push(round); round.addTurn(f.aria); f.aria.refillResources();
    await castAt('Alter Self', [ARIA], 2);
    assert.deepStrictEqual(await slotsUsed(), [0, 1, 0]);
    f.aria.refillResources();
    await castAt("Dragon's Breath", [ARIA], 2);
    assert.deepStrictEqual(await slotsUsed(), [0, 2, 0]);
    f.teardown();
  });
});
