// Standalone check for 2024 Armor Training — `tsx src/rules/armorTraining.selfcheck.ts` from packages/api.
// Asserts: untrained body armor gives Disadvantage on Str/Dex D20 Tests and attacks (not Cha attacks or other saves) and blocks
// casting; trained armor does neither; an untrained Shield gives no AC.
import assert from 'node:assert';
import type { Character } from 'shared';
import { ChainMail, Shield, calcAC, untrainedArmorCastBlocker, untrainedArmorWorn } from 'shared';
import { conditionModeSources } from '../combat/conditions/rollModeFor.ts';

const hero = (cls: string, equipment: Character['equipment']): Character => ({
  id: 'hero', campaignId: 'cid', name: 'Hero', species: 'Human', background: 'Sage', class: cls,
  stats: { str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10 },
  inventory: [new ChainMail(), new Shield()], equipment,
} as unknown as Character);

const wizard = hero('Wizard', { body: 'chain-mail' });
assert.ok(untrainedArmorWorn(wizard), 'Wizard in chain mail is untrained');
assert.ok(conditionModeSources(wizard, 'check', 'dex').some(s => s.sign < 0), 'Dex check: Disadvantage');
assert.ok(conditionModeSources(wizard, 'save', 'str').some(s => s.sign < 0), 'Str save: Disadvantage');
assert.ok(conditionModeSources(wizard, 'attack', 'dex').some(s => s.sign < 0), 'Dex attack: Disadvantage');
assert.equal(conditionModeSources(wizard, 'attack', 'cha').length, 0, 'Cha attack (Pact of the Blade): unaffected');
assert.equal(conditionModeSources(wizard, 'save', 'wis').length, 0, 'Wis save: unaffected');
assert.ok(untrainedArmorCastBlocker(wizard), 'Wizard in chain mail cannot cast');

const fighter = hero('Fighter', { body: 'chain-mail', offHand: 'shield' });
assert.equal(untrainedArmorWorn(fighter), undefined, 'Fighter is trained');
assert.equal(conditionModeSources(fighter, 'check', 'dex').length, 0);
assert.equal(untrainedArmorCastBlocker(fighter), null);
assert.equal(calcAC(fighter), 18, 'Fighter: chain mail 16 + shield 2');

const shieldWizard = hero('Wizard', { offHand: 'shield' });
assert.equal(calcAC(shieldWizard), 12, 'Wizard: 10 + Dex 2, untrained shield adds nothing');
assert.equal(untrainedArmorCastBlocker(shieldWizard), null, 'an untrained shield alone does not block casting');

console.log('armorTraining selfcheck: ok');
