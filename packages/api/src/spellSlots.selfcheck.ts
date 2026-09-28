// Standalone invariant check for the 2024 spell slot tables + multiclass accumulation (shared/types/character.ts) —
// no test framework in this repo, so this is the one runnable check:
// `tsx src/spellSlots.selfcheck.ts` from packages/api.
import assert from 'node:assert';
import type { Character, CharacterStats } from 'shared';
import { arcaneRecovery } from './rest.ts';
import { spellSlotTable, spellSlotsLeft, spendSpellSlot, castableSlotLevels, hasSpellSlots, magicInitiateKeyForSpell, freeCastKeyForSpell } from 'shared';

const stats: CharacterStats = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
function char(className: string, level: number, classes?: { class: string; level: number }[]): Character {
  return {
    id: 'c1', campaignId: 'cid', name: 'Hero', species: 'Human', background: 'Sage', class: className,
    level, ...(classes ? { classes } : {}),
    stats, skillProficiencies: [], password: '', portraitPath: '', tokenPath: '', createdAt: '',
  };
}

const slots = (c: Character) => spellSlotTable(c).slots;

// Single full caster: the 2024 Spell Slots table, row by row at its landmarks.
assert.deepStrictEqual(slots(char('Wizard', 1)), [2, 0, 0, 0, 0, 0, 0, 0, 0]);
assert.deepStrictEqual(slots(char('Wizard', 3)), [4, 2, 0, 0, 0, 0, 0, 0, 0]);
assert.deepStrictEqual(slots(char('Cleric', 5)), [4, 3, 2, 0, 0, 0, 0, 0, 0]);
assert.deepStrictEqual(slots(char('Druid', 11)), [4, 3, 3, 3, 2, 1, 0, 0, 0]);
assert.deepStrictEqual(slots(char('Bard', 17)), [4, 3, 3, 3, 2, 1, 1, 1, 1]);
assert.deepStrictEqual(slots(char('Sorcerer', 20)), [4, 3, 3, 3, 3, 2, 2, 1, 1]);

// Non-caster: nothing at all.
assert.deepStrictEqual(spellSlotTable(char('Fighter', 5)), { slots: [0, 0, 0, 0, 0, 0, 0, 0, 0], pact: undefined });
assert.strictEqual(hasSpellSlots(char('Fighter', 5)), false);

// Pact Magic: its own count and a single slot level, off the Warlock's own level.
assert.deepStrictEqual(spellSlotTable(char('Warlock', 1)).pact, { count: 1, level: 1 });
assert.deepStrictEqual(spellSlotTable(char('Warlock', 2)).pact, { count: 2, level: 1 });
assert.deepStrictEqual(spellSlotTable(char('Warlock', 3)).pact, { count: 2, level: 2 });
assert.deepStrictEqual(spellSlotTable(char('Warlock', 9)).pact, { count: 2, level: 5 });
assert.deepStrictEqual(spellSlotTable(char('Warlock', 11)).pact, { count: 3, level: 5 });
assert.deepStrictEqual(spellSlotTable(char('Warlock', 17)).pact, { count: 4, level: 5 });
assert.deepStrictEqual(slots(char('Warlock', 17)), [0, 0, 0, 0, 0, 0, 0, 0, 0]);

// Half casters (2024: Spellcasting at level 1, round up) — the Paladin table at its landmarks.
assert.deepStrictEqual(slots(char('Paladin', 1)), [2, 0, 0, 0, 0, 0, 0, 0, 0]);
assert.deepStrictEqual(slots(char('Paladin', 2)), [2, 0, 0, 0, 0, 0, 0, 0, 0]);
assert.deepStrictEqual(slots(char('Ranger', 5)), [4, 2, 0, 0, 0, 0, 0, 0, 0]);
assert.deepStrictEqual(slots(char('Paladin', 9)), [4, 3, 2, 0, 0, 0, 0, 0, 0]);
assert.deepStrictEqual(slots(char('Ranger', 17)), [4, 3, 3, 3, 1, 0, 0, 0, 0]);
assert.deepStrictEqual(slots(char('Paladin', 20)), [4, 3, 3, 3, 2, 0, 0, 0, 0]);
assert.deepStrictEqual(slots(char('Artificer', 1)), [2, 0, 0, 0, 0, 0, 0, 0, 0]);

// Multiclass: Wizard 3 (3) + Paladin 3 (2) = caster level 5.
assert.deepStrictEqual(slots(char('Wizard', 3, [{ class: 'Wizard', level: 3 }, { class: 'Paladin', level: 3 }])), [4, 3, 2, 0, 0, 0, 0, 0, 0]);
// Wizard 3 + Warlock 3: separate pools.
const wizLock = char('Wizard', 3, [{ class: 'Wizard', level: 3 }, { class: 'Warlock', level: 3 }]);
assert.deepStrictEqual(spellSlotTable(wizLock), { slots: [4, 2, 0, 0, 0, 0, 0, 0, 0], pact: { count: 2, level: 2 } });
// A non-caster class adds nothing.
assert.deepStrictEqual(slots(char('Fighter', 1, [{ class: 'Fighter', level: 5 }, { class: 'Wizard', level: 1 }])), [2, 0, 0, 0, 0, 0, 0, 0, 0]);
// Falls back to class/level with no classes array.
assert.deepStrictEqual(slots(char('Sorcerer', 2)), slots(char('Sorcerer', 2, [{ class: 'Sorcerer', level: 2 }])));

// Spending: pact slot first when it's at that level, else that exact level's regular slot.
const spent = spendSpellSlot(wizLock, 2)!;
assert.deepStrictEqual(spent, { spellSlotsUsed: [0, 0, 0, 0, 0, 0, 0, 0, 0], pactSlotsUsed: 1 });
const spent2 = spendSpellSlot({ ...wizLock, ...spent, pactSlotsUsed: 2 }, 2)!;
assert.deepStrictEqual(spent2.spellSlotsUsed, [0, 1, 0, 0, 0, 0, 0, 0, 0]);
assert.strictEqual(spendSpellSlot({ ...wizLock, spellSlotsUsed: [0, 2], pactSlotsUsed: 2 }, 2), undefined);
assert.strictEqual(spendSpellSlot(char('Wizard', 1), 2), undefined);
// Castable levels: a 1st-level spell can go in any free slot at or above it, pact included.
assert.deepStrictEqual(castableSlotLevels(wizLock, 1), [1, 2]);
assert.deepStrictEqual(castableSlotLevels({ ...wizLock, spellSlotsUsed: [4], pactSlotsUsed: 2 }, 1), [2]);
assert.deepStrictEqual(spellSlotsLeft({ ...wizLock, spellSlotsUsed: [1] }), { slots: [3, 2, 0, 0, 0, 0, 0, 0, 0], pact: 2 });

// Arcane Recovery: highest spent slot that fits the budget first, never above 5th.
assert.deepStrictEqual(arcaneRecovery([2, 1, 1], 3), [2, 1, 0]);      // one 3rd
assert.deepStrictEqual(arcaneRecovery([2, 1, 0], 3), [1, 0, 0]);      // a 2nd + a 1st
assert.deepStrictEqual(arcaneRecovery([0, 0, 0, 0, 0, 1], 10), [0, 0, 0, 0, 0, 1]); // 6th never

// Magic Initiate: the spell's recorded source picks the charge, so a Human with two Magic Initiate
// feats (Sage background + Versatile Cleric) spends the right one, and a class spell spends none.
const human = { ...char('Wizard', 1), speciesOriginFeat: 'Magic Initiate (Cleric)', spellSources: { 'Sleep': 'Magic Initiate (Wizard)', 'Bless': 'Magic Initiate (Cleric)', 'Magic Missile': 'Wizard' } };
assert.strictEqual(magicInitiateKeyForSpell(human, 'Bless'), 'magicInitiateClericSpell');
assert.strictEqual(magicInitiateKeyForSpell(human, 'Sleep'), 'magicInitiateWizardSpell');
assert.strictEqual(magicInitiateKeyForSpell(human, 'Magic Missile'), undefined);

// Pre-spellSources save: a non-caster's 1st-level spell can only be its Magic Initiate one; a
// caster's can't be told apart, so it uses slots.
assert.strictEqual(magicInitiateKeyForSpell(char('Fighter', 1), 'Sleep'), 'magicInitiateWizardSpell');
assert.strictEqual(magicInitiateKeyForSpell(char('Wizard', 1), 'Sleep'), undefined);

// Class free casts: a spell learned under a class pool's label spends that pool first.
const smiter = { ...char('Paladin', 2), spellSources: { 'Divine Smite': "Paladin's Smite", 'Bless': 'Paladin' } };
assert.strictEqual(freeCastKeyForSpell(smiter, 'Divine Smite'), 'paladinsSmite');
assert.strictEqual(freeCastKeyForSpell(smiter, 'Bless'), undefined);
const arcanist = { ...char('Warlock', 11), spellSources: { 'Mass Suggestion': 'Mystic Arcanum (6th)' } };
assert.strictEqual(freeCastKeyForSpell(arcanist, 'Mass Suggestion'), 'mysticArcanum6');
assert.deepStrictEqual(castableSlotLevels(arcanist, 6), []); // no 6th-level slot — only the Arcanum pool casts it

console.log('spellSlots.selfcheck: all assertions passed');
