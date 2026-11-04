const assert = {
  equal(actual: unknown, expected: unknown) { if (actual !== expected) throw new Error(`${actual} !== ${expected}`); },
  deepEqual(actual: unknown, expected: unknown) { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`); },
};
import { Crystal, Orb, Rod } from '../types/itemCatalog.ts';
import { ladderKind, ladderChargeFor, ladderOnly, crystalDcPenalty, ladderFocusFor, ladderSpellNames, focusAttackLines, orbSpellAvailable, orbDay, orbForSpell, orbSpellNames } from './orbLegend.ts';
const orb = new Orb({ id: 'renamed-orb', name: 'Watcher' });
const char = { inventory: [orb], equipment: { mainHand: orb.id } };
for (const [legend, names] of [[0, ['Message']], [249, ['Message']], [250, ['Message', 'Clairvoyance']], [600, ['Message', 'Clairvoyance', 'Sending']], [1000, ['Message', 'Clairvoyance', 'Sending', 'Scrying']]] as const) {
  orb.orbLegend = legend;
  assert.deepEqual(orbSpellNames(char), names);
}
assert.equal(orbForSpell(char, 'Fireball'), undefined);
assert.deepEqual(orbSpellNames({ ...char, equipment: {} }), []);
assert.equal(orbDay(6 * 3600 - 1), -1);
assert.equal(orbDay(6 * 3600), 0);
assert.equal(orbDay(86400 + 6 * 3600), 1);


orb.orbSpellDays = { Sending: 0 };
assert.equal(orbSpellAvailable(orb, 'Sending', 0), false);
assert.equal(orbSpellAvailable(orb, 'Sending', 1), true);
assert.equal(orbSpellAvailable(orb, 'Clairvoyance', 0), true);
assert.equal(orbSpellAvailable(orb, 'Message', 0), true);

// Both hand slots impose the same non-stacking spell-attack tradeoff; a packed orb does nothing.
assert.deepEqual(focusAttackLines(char), [{ label: 'Orb', value: -1 }]);
assert.deepEqual(focusAttackLines({ ...char, equipment: { offHand: orb.id } }), [{ label: 'Orb', value: -1 }]);
assert.deepEqual(focusAttackLines({ ...char, equipment: {} }), []);
const second = new Orb({ id: 'second-orb' });
assert.deepEqual(focusAttackLines({ inventory: [orb, second], equipment: { mainHand: orb.id, offHand: second.id } }), [{ label: 'Orb', value: -1 }]);

// Crystal: half the orb's levels, cast in combat; the cantrip is at will, the rest once a day; -1 save DC while held.
const crystal = new Crystal({ id: 'renamed-crystal', name: 'Shard' });
const mage = { inventory: [crystal], equipment: { offHand: crystal.id } };
for (const [legend, names] of [[0, ['Ray of Frost']], [250, ['Ray of Frost', 'Magic Missile']], [600, ['Ray of Frost', 'Magic Missile', 'Scorching Ray']], [1000, ['Ray of Frost', 'Magic Missile', 'Scorching Ray', 'Lightning Bolt']]] as const) {
  crystal.orbLegend = legend;
  assert.deepEqual(ladderSpellNames(mage), names);
}
assert.equal(ladderFocusFor(mage, 'Message'), undefined);
assert.equal(ladderFocusFor(char, 'Ray of Frost'), undefined);
assert.equal(ladderChargeFor(mage, 'Ray of Frost'), undefined); // a cantrip never needs a charge
assert.equal(ladderChargeFor(mage, 'Lightning Bolt')?.id, crystal.id);
crystal.focusSpent = ['Lightning Bolt'];
assert.equal(ladderChargeFor(mage, 'Lightning Bolt'), undefined);
assert.equal(ladderChargeFor(mage, 'Scorching Ray')?.id, crystal.id);
assert.equal(ladderOnly(mage, 'Magic Missile'), true);
assert.equal(ladderOnly({ ...mage, spells: ['Magic Missile'] }, 'Magic Missile'), false);
assert.equal(crystalDcPenalty(mage), 1);
assert.equal(crystalDcPenalty({ ...mage, equipment: {} }), 0);
assert.deepEqual(focusAttackLines(mage), []);

// Rod: same ladder rules, its own spells; -1 spell attack while held, save DCs untouched. A pre-focusKind rod still reads as one.
const rod = new Rod({ id: 'rod-1', orbLegend: 600 });
const warden = { inventory: [rod], equipment: { mainHand: rod.id } };
assert.deepEqual(ladderSpellNames(warden), ['Shocking Grasp', 'Entangle', 'Hold Person']);
assert.equal(ladderChargeFor(warden, 'Slow'), undefined);
assert.equal(ladderChargeFor(warden, 'Hold Person')?.id, rod.id);
assert.deepEqual(focusAttackLines(warden), [{ label: 'Rod', value: -1 }]);
// An orb and a rod together: still -1, not -2.
assert.deepEqual(focusAttackLines({ inventory: [orb, rod], equipment: { mainHand: orb.id, offHand: rod.id } }), [{ label: 'Orb / Rod', value: -1 }]);
assert.equal(crystalDcPenalty(warden), 0);
assert.equal(ladderKind({ ...rod, focusKind: undefined, id: 'x', name: 'Rod' }), 'rod');
assert.equal(ladderKind(orb), undefined);

console.log('orbLegend selfcheck ok');
